#!/usr/bin/env python3
"""Source "lnh": the 16 clubs of the French league (Daikin StarLigue 2026-27).

Writes data/raw/lnh.json (schema: docs/DATA.md, section 2).

    python3 -I tools/data/fetch_lnh.py                 # everything, cache first
    python3 -I tools/data/fetch_lnh.py --stage lnh     # only download www.lnh.fr
    python3 -I tools/data/fetch_lnh.py --stage wiki    # only download Wikipedia
    python3 -I tools/data/fetch_lnh.py --stage build   # only build the JSON file
    python3 -I tools/data/fetch_lnh.py --offline       # never touch the network

Every page is cached under $HANDBALL_CACHE/lnh/, so a second run needs no network.

Sources
  www.lnh.fr         squads, shirt numbers, birth dates, heights, weights, statistics, official index
                     "Score LNH", arenas, standings, photos on which the kits were read
  *.wikipedia.org    accents in names, throwing hand, other positions, national team caps, club colours
  Facts that a page states wrongly or not at all are in the tables FIXES, NAMES, NATIONAL_TEAMS and CLUBS.
"""

from __future__ import annotations

import argparse
import functools
import hashlib
import json
import os
import random
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "raw" / "lnh.json"
CACHE = Path(os.environ.get("HANDBALL_CACHE", "/tmp/claude-0/s/692326871268/scratchpad/cache")) / "lnh"
USER_AGENT = "handball-game-research/1.0"
FETCHED_AT = "2026-12-22"

LNH = "https://www.lnh.fr/"
UNIVERS = {"starligue": "d1-26623", "proligue": "d2-25326"}
SEASONS = {"2026-27": 40, "2025-26": 39}

# id used by the game -> (page slug on lnh.fr, numeric team id on lnh.fr)
TEAMS = {
    "psg": ("paris-saint-germain-handball", 3),
    "nantes": ("hbc-nantes", 18),
    "montpellier": ("montpellier-handball", 1),
    "limoges": ("limoges-handball", 135),
    "chambery": ("chambery-savoie-mont-blanc-handball", 2),
    "saint-raphael": ("saint-raphael-var-handball", 13),
    "toulouse": ("fenix-toulouse-handball", 7),
    "tremblay": ("tremblay-handball", 14),
    "aix": ("provence-aix-universite-club", 55),
    "cesson-rennes": ("cesson-rennes-metropole-hb", 20),
    "nimes": ("usam-nimes-gard", 12),
    "selestat": ("selestat-alsace-handball", 17),
    "dunkerque": ("dunkerque-handball-grand-littoral", 6),
    "chartres": ("c-chartres-metropole-handball", 59),
    "saran": ("saran-loiret-handball", 151),
    "caen": ("caen-handball", 238),
}

POSITIONS = {
    "Gardien": "GK",
    "Ailier Gauche": "LW",
    "Arrière Gauche": "LB",
    "Demi Centre": "CB",
    "Arrière Droit": "RB",
    "Ailier Droit": "RW",
    "Pivot": "PV",
}


def log(*args):
    print(time.strftime("%H:%M:%S"), *args, flush=True)


# --------------------------------------------------------------------------- network and cache


class Missing(Exception):
    """The page does not exist (HTTP 404), or it is not cached and --offline is set."""


class Http:
    """Cache first, network second, one request per second and per host, backoff on 429/5xx."""

    def __init__(self, offline=False):
        self.offline = offline
        self.last = {}
        self.count = 0

    def fetch(self, key, url, data=None, headers=None, interval=1.1):
        path = CACHE / key
        if path.exists():
            return path.read_bytes()
        gone = path.with_name(path.name + ".404")
        if self.offline or gone.exists():
            raise Missing(url)
        body = self._request(url, data, headers or {}, interval, gone)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".part")
        tmp.write_bytes(body)
        tmp.replace(path)
        return body

    def _request(self, url, data, headers, interval, gone):
        host = urllib.parse.urlsplit(url).netloc
        payload = urllib.parse.urlencode(data).encode() if data else None
        for attempt in range(14):
            pause = self.last.get(host, 0) + interval - time.monotonic()
            if pause > 0:
                time.sleep(pause)
            request = urllib.request.Request(url, data=payload, headers={"User-Agent": USER_AGENT, **headers})
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    body = response.read()
                self.last[host] = time.monotonic()
                self.count += 1
                return body
            except urllib.error.HTTPError as error:
                self.last[host] = time.monotonic()
                if error.code == 404:
                    gone.parent.mkdir(parents=True, exist_ok=True)
                    gone.write_text(url)
                    raise Missing(url) from None
                if error.code not in (429, 500, 502, 503, 504):
                    raise
                reason = f"HTTP {error.code}"
                wait = max(float(error.headers.get("Retry-After") or 0), 0)
            except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as error:
                self.last[host] = time.monotonic()
                reason, wait = str(error)[:80], 0
            wait = max(wait, min(90, 4 * 2 ** min(attempt, 5))) + random.uniform(0, 3)
            log(f"  {reason} on {host}, new try in {wait:.0f} s")
            time.sleep(wait)
        raise RuntimeError(f"too many failures: {url}")


HTTP = Http()


def soup(body):
    return BeautifulSoup(body, "lxml")


def text(node):
    return " ".join(node.get_text(" ").replace("\xa0", " ").split()) if node else ""


# --------------------------------------------------------------------------- www.lnh.fr


def lnh_page(key, path):
    return HTTP.fetch(f"site/{key}.html", LNH + path)


def lnh_ajax(key, controller, action, referer, **params):
    """The site fills its tables with a POST on /ajaxpost1 (see makePluginFilterRequest in scripts/apps.js)."""
    cache_keys = "univers,contents_controller,contents_action," + ",".join(params)
    return HTTP.fetch(
        f"site/{key}.html",
        LNH + "ajaxpost1",
        data={**params, "contents_controller": controller, "contents_action": action, "cache": "yes", "cacheKeys": cache_keys},
        headers={"X-Requested-With": "XMLHttpRequest", "Referer": LNH + referer},
    )


def number(value):
    """'53,85 %' -> 53.85 ; '9' -> 9 ; '' -> None"""
    match = re.search(r"-?\d+(?:[.,]\d+)?", (value or "").replace("\u202f", "").replace(" ", ""))
    if not match:
        return None
    raw = match.group().replace(",", ".")
    return float(raw) if "." in raw else int(raw)


def pair(value):
    """'42 / 78' -> (42, 78)"""
    match = re.search(r"(\d+)\s*/\s*(\d+)", value or "")
    return (int(match.group(1)), int(match.group(2))) if match else (None, None)


def seconds(value):
    """'51:28' or '09:04:38' -> seconds"""
    parts = re.findall(r"\d+", value or "")
    if len(parts) not in (2, 3):
        return None
    total = 0
    for part in parts:
        total = total * 60 + int(part)
    return total


def is_upper(word):
    """The site upper-cases family names but leaves accented letters alone: 'MATHé', 'RODRíGUEZ'."""
    letters = [c for c in word if c.isascii() and c.isalpha()]
    return bool(letters) and all(c.isupper() for c in letters)


def squad(team_id, season):
    """All the players of a club for one season: professionals, then training centre."""
    page, team = TEAMS[team_id]
    body = lnh_ajax(
        f"squad_{team_id}_{season}", "sportsPlayers", "team_index_ajax", f"daikin-starligue/equipes/{page}",
        seasons_id=SEASONS[season], teams_id=team, univers=UNIVERS["starligue"],
    )
    staff, players = [], []
    for section in soup(body).select("section"):
        title = text(section.select_one("h2"))
        for card in section.select("a.players-listing-item"):
            href = card.get("href", "")
            words = text(card.select_one(".name")).split()
            role = text(card.select_one(".description"))
            slug = href.rstrip("/").split("/")[-1]
            if "/staffs/" in href:
                staff.append({"name": " ".join(words), "role": role, "slug": slug})
                continue
            # "Bjarki Mar ELISSON": the family name is the upper case tail
            cut = len(words)
            while cut > 0 and (is_upper(words[cut - 1]) or words[cut - 1] == "-"):
                cut -= 1
            address = re.search(r"url\(([^)]+)\)", str(card.select_one(".col-picture")))
            address = address.group(1) if address and "silhouette" not in address.group(1) else None
            picture = re.search(r"-(\d+)-\d+\.\w+$", address or "")
            players.append({
                "slug": slug,
                "id": picture.group(1) if picture else None,
                "first": " ".join(words[:cut]),
                "last": " ".join(words[cut:]),
                "num": number(text(card.select_one(".number"))),
                "pos": role,
                "pro": "professionnelle" in title.lower(),
                "section": title,
                "photo": address,
            })
    return staff, players


@functools.lru_cache(maxsize=None)
def player_page(slug):
    try:
        d = soup(lnh_page(f"player_{slug}", f"daikin-starligue/joueurs/{slug}"))
    except Missing:  # a few pages are dead links on the site itself
        return {"name": "", "pos": "", "num": None, "id": None, "info": {}}
    info = {}
    for row in d.select(".listing-infos .row-infos"):
        label = text(row.select_one(".col-label")).rstrip(" :")
        if label:
            info[label] = text(row.select_one(".col-value"))
        else:
            info.setdefault("notes", []).append(text(row))
    ident = d.select_one("input[name=players_id]")
    return {
        "name": text(d.select_one(".player-name-row h2") or d.select_one(".players-view-top h2")),
        "pos": text(d.select_one(".players-view-top .position")),
        "num": number(text(d.select_one(".players-view-top .number"))),
        "id": ident.get("value") if ident else None,
        "info": info,
    }


def season_tab(player_id, slug, season, univers):
    """Season totals and match list of one player in one competition, or None."""
    body = lnh_ajax(
        f"season_{player_id}_{season}_{univers}", "sportsPlayers", "view_tab_season", f"daikin-starligue/joueurs/{slug}",
        players_id=player_id, seasons_id=SEASONS[season], univers=UNIVERS[univers],
        default_univers=UNIVERS["starligue"], url=f"joueurs/{slug}",
    )
    d = soup(body)
    selected = {}
    options = {}
    for select in d.select("select"):
        options[select.get("name")] = [o.get("value") for o in select.select("option")]
        for option in select.select("option[selected]"):
            selected[select.get("name")] = option.get("value")
    totals = {}
    for item in d.select(".stats-items"):
        if "w-large" in (item.get("class") or []):
            continue
        totals[text(item.select_one(".col-label"))] = text(item.select_one(".col-value"))
    table = d.select_one("table.table-stats")
    rows, total_row, head = [], None, []
    if table:
        head = [text(th) for th in table.select("thead th")]
        for tr in table.select("tbody tr"):
            cells = [text(td) for td in tr.select("td")]
            if "total" in (tr.get("class") or []):
                total_row = dict(zip(head, cells))
            else:
                rows.append(dict(zip(head, cells)))
    return {"selected": selected, "options": options, "totals": totals, "rows": rows, "total_row": total_row}


def stats_table(kind, univers, season, orderby, page):
    """One page (50 lines) of the public statistics tables. kind: joueurs | gardiens"""
    league = {"starligue": "daikin-starligue", "proligue": "proligue"}[univers]
    body = lnh_ajax(
        f"table_{kind}_{univers}_{season}_{orderby}_{page}", "sportsPlayersStats", "index_ajax", f"{league}/stats/{kind}",
        seasons_id=SEASONS[season], multi_days_id="all", multi_teams_id="all", multi_teams_against="all",
        multi_positions_name="Gardien" if kind == "gardiens" else "all", orderby=orderby, type=kind,
        univers=UNIVERS[univers], **{"pagination-items": 50, "pagination-current": page},
    )
    d = soup(body)
    head = [text(th) for th in d.select("thead th")]
    rows = []
    for tr in d.select("tbody tr"):
        link = tr.select_one("a[href*='joueurs/']")
        if not link:
            continue
        logo = tr.select_one(".logo img")
        row = dict(zip(head[1:], [text(td) for td in tr.select("td")][1:]))
        row["slug"] = link.get("href").rstrip("/").split("/")[-1]
        row["name"] = text(link)
        row["logo"] = logo.get("src").rsplit("/", 1)[-1].split("__")[0] if logo else None
        rows.append(row)
    pages = [int(a.get("name")) for a in d.select("a.pagination-bt") if (a.get("name") or "").isdigit()]
    return rows, max(pages, default=page)


def full_table(kind, univers, season, orderby):
    rows, last = stats_table(kind, univers, season, orderby, 1)
    page = 1
    while page < last:
        page += 1
        more, seen = stats_table(kind, univers, season, orderby, page)
        rows += more
        last = max(last, seen)
    return rows


@functools.lru_cache(maxsize=None)
def standings(univers, season):
    league = {"starligue": "daikin-starligue", "proligue": "proligue"}[univers]
    body = lnh_ajax(
        f"standings_{univers}_{season}", "sportsStandings", "index_ajax", f"{league}/classement",
        seasons_id=SEASONS[season], univers=UNIVERS[univers],
    )
    rows = []
    for tr in soup(body).select("tbody tr"):
        link = tr.select_one("a[href*='equipes/']")
        name = text(tr.select_one(".name"))
        if link or name:
            rows.append({
                "slug": link.get("href").rstrip("/").split("/")[-1] if link else None,
                "name": name,
                "cells": [text(td) for td in tr.select("td")],
            })
    return rows


def team_page(team_id):
    page, _ = TEAMS[team_id]
    d = soup(lnh_page(f"team_{team_id}", f"daikin-starligue/equipes/{page}"))
    halls = []
    for box in d.select(".team-infos .col-infos"):
        if "salle" in text(box.select_one(".infos-title")).lower():
            for item in box.select(".infos-item"):
                lines = [" ".join(t.replace("\xa0", " ").split()) for t in item.stripped_strings]
                halls.append([t for t in lines if t])
    awards = [[text(c) for c in tr.select(".cell-award")] for tr in d.select("tr") if tr.select(".cell-award")]
    return {"name": text(d.select_one(".team-head h2")), "halls": halls, "awards": awards}


def download_lnh():
    lnh_page("clubs", "daikin-starligue/clubs")
    for univers in UNIVERS:
        for season in SEASONS:
            standings(univers, season)
    appeared = {}
    for univers in UNIVERS:
        for season in SEASONS:
            for kind in ("joueurs", "gardiens"):
                rows = full_table(kind, univers, season, "note_lnh")
                log(f"table {kind} {univers} {season}: {len(rows)} lines")
                for row in rows:
                    appeared.setdefault(row["slug"], set()).add((univers, season))
    for team_id in TEAMS:
        team_page(team_id)
        staff, players = squad(team_id, "2026-27")
        squad(team_id, "2025-26")
        wanted = [p for p in players if p["pro"] or ("starligue", "2026-27") in appeared.get(p["slug"], ())]
        log(f"{team_id}: {len(players)} players on the club page, {len(wanted)} kept; coach {staff[:1]}")
        for player in wanted:
            ident = player_page(player["slug"])["id"] or player["id"]
            if not ident:
                log("  no player id:", player["slug"])
                continue
            for season in SEASONS:
                for univers in UNIVERS:
                    if univers == "starligue" or (univers, season) in appeared.get(player["slug"], ()):
                        season_tab(ident, player["slug"], season, univers)
    log("lnh.fr done,", HTTP.count, "requests")


# --------------------------------------------------------------------------- Wikipedia

WIKI_SEASON = "Championnat de France masculin de handball 2026-2027"
WIKI_CLUBS = {
    "psg": "Paris Saint-Germain (handball)",
    "nantes": "Handball Club de Nantes",
    "montpellier": "Montpellier Handball",
    "limoges": "Limoges Handball",
    "chambery": "Chambéry Savoie Mont Blanc Handball",
    "saint-raphael": "Saint-Raphaël Var Handball",
    "toulouse": "Fenix Toulouse Handball",
    "tremblay": "Tremblay Handball",
    "aix": "Provence Aix Université Club handball",
    "cesson-rennes": "Cesson Rennes Métropole Handball",
    "nimes": "USAM Nîmes Gard",
    "selestat": "Sélestat Alsace Handball",
    "dunkerque": "Dunkerque Handball Grand Littoral",
    "chartres": "C' Chartres Métropole handball",
    "saran": "Saran Loiret Handball",
    "caen": "Caen Handball",
}
LANGS = ("fr", "de", "en")


def wiki_key(lang, title):
    return f"wiki/{lang}/{hashlib.sha1(title.encode()).hexdigest()}.json"


def wiki_api(lang, key, params, interval=2.0):
    body = HTTP.fetch(key, f"https://{lang}.wikipedia.org/w/api.php", interval=interval,
                      data={"action": "query", "format": "json", "formatversion": 2, **params})
    return json.loads(body)


def wiki_pages(lang, titles):
    """{requested title: {"title", "text", "date", "links": {lang: title}} or None if the page does not exist}"""
    titles = [t for t in dict.fromkeys(titles) if t]
    need = [t for t in titles if not (CACHE / wiki_key(lang, t)).exists()]
    if not HTTP.offline:
        for start in range(0, len(need), 40):
            chunk = need[start:start + 40]
            digest = hashlib.sha1("|".join(chunk).encode()).hexdigest()
            pages, moved, more, step = {}, {}, {}, 0
            while True:
                answer = wiki_api(lang, f"wiki/{lang}/batches/{digest}_{step}.json", {
                    "prop": "revisions|langlinks", "rvprop": "content|timestamp", "rvslots": "main",
                    "lllimit": "max", "redirects": 1, "titles": "|".join(chunk), **more,
                })
                query = answer.get("query", {})
                for kind in ("normalized", "redirects"):
                    moved.update({m["from"]: m["to"] for m in query.get(kind, [])})
                for page in query.get("pages", []):
                    entry = pages.setdefault(page["title"], {"title": page["title"], "text": None, "date": None, "links": {}})
                    for revision in page.get("revisions", []):
                        entry["text"] = revision["slots"]["main"]["content"]
                        entry["date"] = revision["timestamp"]
                    entry["links"].update({link["lang"]: link["title"] for link in page.get("langlinks", []) if link["lang"] in LANGS})
                more = answer.get("continue")
                step += 1
                if not more:
                    break
            for title in chunk:
                final = title
                for _ in range(4):
                    final = moved.get(final, final)
                entry = pages.get(final)
                path = CACHE / wiki_key(lang, title)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(entry if entry and entry["text"] else None, ensure_ascii=False), encoding="utf-8")
            log(f"  {lang}.wikipedia: {min(start + 40, len(need))}/{len(need)} titles")
    result = {}
    for title in titles:
        path = CACHE / wiki_key(lang, title)
        result[title] = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    return result


def wiki_category(lang, name):
    """Titles of the articles of a category."""
    titles, more, step = [], {}, 0
    while True:
        try:
            answer = wiki_api(lang, f"wiki/{lang}/categories/{hashlib.sha1(name.encode()).hexdigest()}_{step}.json", {
                "list": "categorymembers", "cmtitle": f"Category:{name}", "cmtype": "page", "cmnamespace": 0,
                "cmlimit": 500, **more})
        except Missing:  # --offline, and never downloaded
            return titles
        titles += [member["title"] for member in answer.get("query", {}).get("categorymembers", [])]
        more, step = answer.get("continue"), step + 1
        if not more:
            return titles


def template(wikitext, name):
    """Parameters of every template whose name starts with `name`, unnamed ones in a list under the key ""."""
    found = []
    for match in re.finditer(r"\{\{\s*" + name, wikitext, flags=re.I):
        depth, i, parts, piece = 0, match.start(), [], match.start() + 2
        while i < len(wikitext):
            two = wikitext[i:i + 2]
            if two in ("{{", "[["):
                depth += 1
                i += 2
            elif two in ("}}", "]]"):
                depth -= 1
                if depth == 0:
                    parts.append(wikitext[piece:i])
                    break
                i += 2
            else:
                if wikitext[i] == "|" and depth == 1:
                    parts.append(wikitext[piece:i])
                    piece = i + 1
                i += 1
        params = {"": []}
        for part in parts[1:]:
            part = re.sub(r"<!--.*?-->", "", part, flags=re.S)
            if "=" in re.sub(r"<ref.*", "", part, flags=re.S):
                key, value = part.split("=", 1)
                params.setdefault(key.strip().lower(), value.strip())
            else:
                params[""].append(part.strip())
        found.append(params)
    return found


def plain(value):
    """Wikitext -> plain text."""
    value = re.sub(r"<ref[^>]*/>|<ref.*?</ref>", "", value or "", flags=re.S)
    value = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", value)
    value = re.sub(r"\{\{(?:Lien|lien|Link|ill|nobr)\|([^|}]*)[^}]*\}\}", r"\1", value)
    value = re.sub(r"<[^>]+>|\{\{[^}]*\}\}|'{2,3}", " ", value)
    return " ".join(value.replace("&nbsp;", " ").split())


@functools.lru_cache(maxsize=None)
def fold(name):
    """'Løvkvist' -> 'lovkvist': comparison key without accents, spaces and hyphens."""
    name = name.lower()
    for a, b in {"ø": "o", "æ": "ae", "œ": "oe", "ß": "ss", "đ": "d", "ð": "d", "þ": "th", "ł": "l", "ı": "i"}.items():
        name = name.replace(a, b)
    name = unicodedata.normalize("NFD", name)
    return "".join(c for c in name if c.isalnum() and not unicodedata.combining(c))


def nice(name):
    """'DE ABREU OLIVEIRA' -> 'De Abreu Oliveira', 'jean-loup' -> 'Jean-Loup'"""
    return re.sub(r"[^\W\d_]+", lambda m: m.group()[0].upper() + m.group()[1:].lower(), name)


def wiki_squads():
    """Player lines ({{HBeff joueur}}) of the 16 club pages: accents, links, birth dates."""
    pages = wiki_pages("fr", list(WIKI_CLUBS.values()))
    lines = []
    for team_id, title in WIKI_CLUBS.items():
        for row in template(pages[title]["text"] if pages[title] else "", "HBeff joueur"):
            first, last = plain(row.get("prénom")), plain(row.get("nom"))
            if first and last:
                link = f"{first} {last}" + (f" ({row['dab']})" if row.get("dab") else "")
                lines.append({"team": team_id, "first": first, "last": last, "title": link, "row": row})
    return lines


def kept_players():
    """The players of the final file: professionals, plus academy players with 30 minutes or more in the league."""
    minutes = {}
    for kind in ("gardiens", "joueurs"):
        for row in full_table(kind, "starligue", "2026-27", "note_lnh"):
            minutes[row["slug"]] = (seconds(row.get("Temps jeu")) or 0) / 60
    kept = {}
    for team_id in TEAMS:
        kept[team_id] = [p for p in squad(team_id, "2026-27")[1] if p["pro"] or minutes.get(p["slug"], 0) >= 30]
    return kept


MONTHS = {}
for _month, _names in enumerate((
        "janvier januar january", "février februar february", "mars märz march", "avril april", "mai may",
        "juin juni june", "juillet juli july", "août august", "septembre september", "octobre oktober october",
        "novembre november", "décembre dezember december"), 1):
    MONTHS.update({_name: _month for _name in _names.split()})
WIKI_BOX = {"fr": "Infobox Handballeur", "de": "Infobox Handballer", "en": "Infobox handball"}
WIKI_BORN = {"fr": "date de naissance", "de": "geburtstag", "en": "birth_date"}
# The page of these players is a dead link on lnh.fr: birth date from de.wikipedia (same club, same shirt).
WIKI_ONLY = {"antonio-areia": "1990-06-21", "pol-valera-rovira": "1998-08-19"}
# Titles that share only one name with the spelling of the league.
WIKI_ALIASES = {"ayyoub-abdi": ["Ayoub Abdi"], "ihor-turchenko": ["Ihor Tourtchenko", "Ihor Turtschenko", "Ihor Turchenko"]}
# Categories used to find the articles whose title is not the plain name of the player.
WIKI_CATEGORIES = {
    "fr": ["Handballeur français", "Handballeur international français", *(f"Joueur {club}" for club in (
        "du Paris Saint-Germain (handball)", "du Handball Club de Nantes", "du Montpellier Handball", "du Limoges Handball",
        "du Chambéry Savoie Mont Blanc Handball", "du Saint-Raphaël Var Handball", "du Fenix Toulouse Handball",
        "du Tremblay Handball", "du Pays d'Aix Université Club Handball", "du Cesson Rennes Métropole Handball",
        "de l'USAM Nîmes Gard", "du Sélestat Alsace Handball", "du Dunkerque Handball Grand Littoral",
        "du C' Chartres Métropole handball", "du Saran Loiret Handball", "du Caen Handball",
        "de l'Union sportive d'Ivry Handball", "de l'Union sportive de Créteil handball", "de l'Istres Provence Handball"))],
    "de": ["Handballspieler (Frankreich)", *(f"{kind} ({club})" for kind in ("Handballspieler", "Handballtorwart") for club in (
        "Paris Saint-Germain", "HBC Nantes", "Montpellier Handball", "Pays d’Aix UC", "Toulouse Handball",
        "Cesson-Rennes Métropole HB", "Saint-Raphaël Var Handball", "Chambéry Savoie HB", "USAM Nîmes", "Limoges Handball"))],
    "en": ["French male handball players", "Expatriate handball players in France", "Montpellier Handball players",
           "Paris Saint-Germain Handball players", "HBC Nantes players", "USAM Nîmes Gard players"],
}


def wiki_date(value):
    """'{{date de naissance|17|3|1989|âge=oui}}', '[[23. Juli]] [[1991]]', '{{birth date and age|1991|7|23}}' -> ISO date"""
    value = re.sub(r"<ref[^>]*/>|<ref.*?</ref>|<ref.*", "", value or "", flags=re.S)
    match = re.search(r"birth.*?\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})", value, flags=re.I | re.S)
    if match:
        return "{:04d}-{:02d}-{:02d}".format(*map(int, match.groups()))
    for match in re.finditer(r"(\d{1,2})(?:er)?\s+([^\W\d_]+|\d{1,2})\s+(\d{4})", re.sub(r"[\[\]|{}./]", " ", value)):
        day, month, year = match.groups()
        month = MONTHS.get(month.lower()) or (int(month) if month.isdigit() else None)
        if month and 1 <= month <= 12:
            return f"{int(year):04d}-{month:02d}-{int(day):02d}"
    return None


def wiki_box(lang, page):
    boxes = template(page["text"], WIKI_BOX[lang]) if page else []
    return boxes[0] if boxes else None


@functools.lru_cache(maxsize=None)
def words(name):
    """'Ian Tarrafeta (handball)' -> ('iantarrafeta', {'ian', 'tarrafeta'})"""
    name = re.sub(r"\s*\(.*\)$", "", name)
    return fold(name), frozenset(fold(w) for w in re.split(r"[\s-]+", name) if len(fold(w)) > 2)


def same_name(player, title):
    """True if a page title and a league name share the family name ('Ian Tarrafeta' = 'Ian TARRAFETA SERRANO')."""
    (name, ours), (other, theirs) = words(f"{player['first']} {player['last']}"), words(title)
    return len(ours & theirs) >= 2 or name == other


def wiki_titles(player, line, extra):
    """Titles worth asking for: the link of the club page, the plain and the usual name, links seen on foreign club pages."""
    name = nice(f"{player['first']} {player['last']}")
    usual = " ".join(NAMES[player["slug"]]) if player["slug"] in NAMES else None
    first, last = nice(player["first"]).split(), nice(player["last"]).split()
    short = f"{first[0]} {last[0]}" if first and len(last) > 1 and len(last[0]) > 3 else None
    return [t for t in dict.fromkeys([line and line["title"], name, usual, short, *extra]) if t]


def wiki_index():
    """{player slug: {lang: page}}: every cached page that is about the player (handball infobox + birth date)."""
    squads = {fold(f"{line['first']} {line['last']}"): line for line in wiki_squads()}
    links = {}
    for lang in ("de", "en"):
        clubs = [page["links"].get(lang) for page in wiki_pages("fr", list(WIKI_CLUBS.values())).values() if page]
        for page in wiki_pages(lang, clubs).values():
            for target in re.findall(r"\[\[([^\]|#:]+)(?:\|[^\]]*)?\]\]", page["text"] if page else ""):
                links.setdefault(lang, {}).setdefault(target.strip(), None)
    index, asked = {}, {lang: [] for lang in LANGS}
    for team_id, players in kept_players().items():
        for player in players:
            line = squads.get(fold(f"{player['first']} {player['last']}"))
            titles = {}
            for lang in LANGS:
                seen = [t for t in links.get(lang, {}) if same_name(player, t)]
                titles[lang] = wiki_titles(player, line, seen)
                titles[lang] += WIKI_ALIASES.get(player["slug"], [])
                asked[lang] += titles[lang]
            index[player["slug"]] = {"player": player, "team": team_id, "titles": titles, "pages": {}}
    for turn in range(3):  # 2nd turn: language links of the pages found; 3rd turn: members of the player categories
        for lang in LANGS if turn == 2 else ():
            listed = [title for name in WIKI_CATEGORIES[lang] for title in wiki_category(lang, name)]
            for entry in index.values():
                if lang not in entry["pages"]:
                    new = [t for t in dict.fromkeys(listed) if same_name(entry["player"], t) and t not in entry["titles"][lang]]
                    entry["titles"][lang] += new
                    asked[lang] += new
        for lang in LANGS:
            wiki_pages(lang, asked[lang])
        for entry in index.values():
            born = player_page(entry["player"]["slug"])["info"].get("Né le")
            born = "-".join(reversed(born.split("/"))) if born else WIKI_ONLY.get(entry["player"]["slug"])
            for lang in LANGS:
                for page in wiki_pages(lang, entry["titles"][lang]).values() if lang not in entry["pages"] else ():
                    box = wiki_box(lang, page)
                    known = box and (same_name(entry["player"], page["title"]) or page["title"] in WIKI_ALIASES.get(entry["player"]["slug"], ()))
                    if known and near(born, wiki_date(box.get(WIKI_BORN[lang]))):
                        entry["pages"][lang] = page
                        break
            for page in list(entry["pages"].values()):
                for lang, title in page["links"].items():
                    if lang not in entry["pages"] and title not in entry["titles"][lang]:
                        entry["titles"][lang].append(title)
                        asked[lang].append(title)
    return index


def near(a, b):
    """Same birth date, or only one of day / month / year differs (typing mistakes happen on both sides)."""
    return bool(a and b) and sum(x != y for x, y in zip(a.split("-"), b.split("-"))) <= 1


def download_wiki():
    wiki_pages("fr", [WIKI_SEASON, WIKI_SEASON.replace("2026-2027", "2025-2026"), *WIKI_CLUBS.values()])
    index = wiki_index()
    for lang in LANGS:
        log(f"{lang}.wikipedia: {sum(lang in e['pages'] for e in index.values())} of {len(index)} players have a page")
    log("no page at all:", ", ".join(slug for slug, e in index.items() if not e["pages"]))


# --------------------------------------------------------------------------- Wikipedia: facts about one player

JUNIOR = re.compile(r"jeune|junior|cadet|espoir|moins de|\b-?\s?\d\d ans|\bU\s?-?\d\d\b|beach|\bB\b|youth|under", re.I)
CODES = {"TW": "GK", "LA": "LW", "RL": "LB", "RM": "CB", "RR": "RB", "RA": "RW", "KM": "PV", "KL": "PV"}


def unwrap(value):
    """Removes references and small layout templates, adds up {{addition|31|1}}."""
    value = re.sub(r"<ref[^>]*/>|<ref.*?</ref>", "", value or "", flags=re.S)
    value = re.sub(r"\{\{addition\|(\d+)\|(\d+)\}\}", lambda m: str(int(m.group(1)) + int(m.group(2))), value)
    value = re.sub(r"\{\{0\}\}|\{\{Note\|[^}]*\}\}", "", value)
    return re.sub(r"\{\{nobr\|((?:[^{}]|\{\{[^{}]*\}\})*)\}\}", r"\1", value)


def record(value):
    """'172 (182)' -> (172, 182) ; '125' -> (125, None)"""
    match = re.search(r"(\d+)\s*(?:\((\d+)\))?", re.sub(r"\[\[[^\]|]*\|([^\]]*)\]\]", r"\1", value or ""))
    return (int(match.group(1)), int(match.group(2)) if match.group(2) else None) if match else None


def wiki_caps(lang, box):
    """(team, caps, goals) of the senior national team, last one in the infobox, or None."""
    found = None
    if lang == "fr":
        for table in template(unwrap(box.get("sélection nationale")), r"(?:trois colonnes|parcours national)"):
            cells = [c.strip() for c in table[""]]
            for i in range(0, len(cells) - 2, 3):
                if cells[i + 1] and not JUNIOR.search(cells[i + 1]) and record(cells[i + 2]):
                    found = (cells[i + 1], *record(cells[i + 2]))
    elif lang == "de":
        numbers = record(unwrap(box.get("länderspiele (tore)")))
        if numbers and box.get("nationalmannschaft"):
            found = (box["nationalmannschaft"], *numbers)
    else:
        for i in range(1, 9):
            team, caps = box.get(f"national_team{i}"), record(unwrap(box.get(f"national_caps{i}")))
            if team and caps and not JUNIOR.search(plain(team)):
                goals = record(re.sub(r"[()]", "", unwrap(box.get(f"national_goals{i}"))))
                found = (team, caps[0], goals[0] if goals else None)
    return found


def wiki_positions(lang, box):
    """Position codes written in the infobox, main one first."""
    if lang == "de":
        words = re.findall(r"\b[A-Z]{2}\b", f"{plain(box.get('position'))} {plain(box.get('zweitposition'))}")
        return list(dict.fromkeys(CODES[w] for w in words if w in CODES))
    value = plain(box.get("poste" if lang == "fr" else "position")).lower()
    found = []
    for word in re.findall(r"gardien|goalkeeper|pivot|line player|demi.centre|cent(?:re|er|ral)|arrière|back|ailier|wing", value):
        left, right = re.search(r"gauche|left", value), re.search(r"droite?\b|right", value)
        if word in ("gardien", "goalkeeper"):
            found.append("GK")
        elif word in ("pivot", "line player"):
            found.append("PV")
        elif word.startswith(("demi", "cent")):
            found.append("CB")
        elif word in ("ailier", "wing"):
            found += ["LW"] * bool(left) + ["RW"] * bool(right)
        elif not (word == "back" and re.fullmatch(r"(?:play)?(?:cent(?:re|er|ral))? ?back", value)):
            found += ["LB"] * bool(left) + ["RB"] * bool(right)
    return list(dict.fromkeys(found))


def metres(value):
    """'{{taille|m=1.93}}', '1,93 m', '{{cvt|193|cm}}' -> 193"""
    match = re.search(r"\b([12])[.,](\d\d)\b", unwrap(value))
    if match:
        return int(match.group(1)) * 100 + int(match.group(2))
    match = re.search(r"\b(1[6-9]\d|2[01]\d)\b", unwrap(value))
    return int(match.group(1)) if match else None


HANDS = {
    "de": (r"\bLinkshänder\b", r"\bRechtshänder\b"),
    "fr": (r"\bgaucher\b", r"\bdroitier\b"),
    "en": (r"\bleft-hand(?:er|ed)\b", r"\bright-hand(?:er|ed)\b"),
}


def wiki_hand(lang, page):
    """Throwing hand: infobox of de.wikipedia, else a word of the article that describes the player."""
    stated = plain(wiki_box(lang, page).get("wurfhand")).lower() if lang == "de" else ""
    if stated.startswith(("link", "recht")):
        return "L" if stated[0] == "l" else "R"
    left, right = (re.search(pattern, page["text"], flags=re.I) for pattern in HANDS[lang])
    return "L" if left and not right else "R" if right and not left else None


# --------------------------------------------------------------------------- facts checked by hand (December 2026)

COUNTRIES = {
    "France": "FRA", "Espagne": "ESP", "Portugal": "POR", "Danemark": "DEN", "Croatie": "CRO", "Suède": "SWE",
    "Slovénie": "SLO", "Tunisie": "TUN", "Serbie": "SRB", "Bosnie": "BIH", "Pologne": "POL", "Ukraine": "UKR",
    "Brésil": "BRA", "Belgique": "BEL", "Hongrie": "HUN", "Islande": "ISL", "Norvège": "NOR", "Italie": "ITA",
    "Cuba": "CUB", "Égypte": "EGY", "Pays-Bas": "NED", "Algérie": "ALG", "Grèce": "GRE", "Géorgie": "GEO",
    "Argentine": "ARG", "Suisse": "SUI", "Biélorussie": "BLR", "Finlande": "FIN", "Monténégro": "MNE", "Japon": "JPN",
}

# Senior national team, when it is not the nationality printed by lnh.fr (Wikipedia: squads, infoboxes).
NATIONAL_TEAMS = {
    "noam-leopold": "SUI", "nemanja-ilic": "SRB", "mohammad-sanad": "EGY", "jean-pierre-dupoux": "BRA",
    "nicolas-bono": "ARG", "igor-mandic": "BIH", "edmilson-araujo": "CPV", "mehdi-harbaoui": "TUN",
}

# Values that are wrong or missing on lnh.fr.
FIXES = {
    "luka-peric": {"height": 195, "weight": 86},  # height and weight swapped on lnh.fr
    "gabriel-cavalcanti": {"height": 197, "weight": 103},  # height and weight swapped on lnh.fr
    "alexandre-tritta": {"height": 187},  # "18 cm" on lnh.fr; fr.wikipedia
    # dead pages on lnh.fr; de.wikipedia
    "antonio-areia": {"nat": "POR", "born": WIKI_ONLY["antonio-areia"], "height": 190, "pos": "RW"},  # "ailier gauche" on lnh.fr
    "pol-valera-rovira": {"nat": "ESP", "born": WIKI_ONLY["pol-valera-rovira"], "height": 187},
    # dead page on lnh.fr; squad sheet of Belgium at the 2023 world championship (ihf.info)
    "raphael-kotters": {"nat": "BEL", "born": "2001-01-21", "height": 194, "weight": 98},
}

# lnh.fr has no accents on capital letters and prints full legal names: usual names, with their accents, as written by
# Wikipedia (articles, squad tables). Not found there, spelled as in the language of the player: Giménez, Jørgensen.
NAMES = {
    "bjarki-mar-elisson-3253": ("Bjarki Már", "Elísson"),
    "mathieu-grebille": ("Mathieu", "Grébille"),
    "luka-karabatic": ("Luka", "Karabatić"),
    "mikkel-lovkvist": ("Mikkel", "Løvkvist"),
    "mateo-maras": ("Mateo", "Maraš"),
    "emil-mellegard": ("Emil", "Mellegård"),
    "wallem-konrad-peleka": ("Wallem", "Peleka"),
    "ferran-sole-sala": ("Ferran", "Solé"),
    "ayyoub-abdi": ("Ayoub", "Abdi"),
    "mateja-dodic": ("Mateja", "Dodić"),
    "imanol-garciandia-alustiza": ("Imanol", "Garciandia"),
    "kauldi-odriozola-yeregui": ("Kauldi", "Odriozola"),
    "rok-ovnicek": ("Rok", "Ovniček"),
    "luka-peric": ("Luka", "Perić"),
    "ivan-pesic": ("Ivan", "Pešić"),
    "ian-tarrafeta-serrano": ("Ian", "Tarrafeta"),
    "andre-wenkegheu-tchambou": ("André", "Wenkegheu"),
    "david-balaguer-romeu": ("David", "Balaguer"),
    "agustin-casado-marcelo": ("Agustín", "Casado"),
    "hugo-bryan-monte-dos-santos": ("Bryan", "Monte"),
    "rogerio-moraes-ferreira": ("Rogério", "Moraes"),
    "pol-valera-rovira": ("Pol", "Valera"),
    "arnau-garcia": ("Arnau", "García"),
    "matej-hrstic": ("Matej", "Hrstić"),
    "jenilson-varela-monteiro": ("Jenilson", "Varela"),
    "matic-groselj": ("Matic", "Grošelj"),
    "sveinn-johannsson": ("Sveinn", "Jóhannsson"),
    "emilien-peyronnet": ("Émilien", "Peyronnet"),
    "queido-traore": ("Queido", "Traoré"),
    "lucas-vanegue": ("Lucas", "Vanègue"),
    "loan-felix-andrieu": ("Loan", "Félix-Andrieu"),
    "sergio-perez-manzanares": ("Sergio", "Pérez Manzanares"),
    "jorge-perez-molina": ("Jorge", "Pérez Molina"),
    "miguel-jose-soares-neves": ("Miguel", "Neves"),
    "nicolas-bono": ("Nicolás", "Bono"),
    "andrea-guillaume": ("Andréa", "Guillaume"),
    "nemanja-ilic": ("Nemanja", "Ilić"),
    "uros-kojadinovic": ("Uroš", "Kojadinović"),
    "goncalo-martins-vieira": ("Gonçalo", "Martins"),
    "enej-slatinek-jovicic": ("Enej", "Slatinek Jovičić"),
    "raphael-kotters": ("Raphael", "Kötters"),
    "antoine-leger": ("Antoine", "Léger"),
    "joze-baznik": ("Jože", "Baznik"),
    "lucas-de-breteche": ("Lucas", "de La Bretèche"),
    "paul-louis-guiraudou": ("Paul-Louis", "Guiraudou"),
    "vanja-ilic": ("Vanja", "Ilić"),
    "daniel-mendes-das-neves": ("Daniel", "Mendes das Neves"),
    "robin-molinie": ("Robin", "Molinié"),
    "adam-nagy": ("Ádám", "Nagy"),
    "mouhamadou-sidibe": ("Mouhamadou", "Sidibé"),
    "magnus-sondena": ("Magnus", "Søndenå"),
    "alexiou-stavros": ("Stavros", "Alexiou"),  # first and last names swapped on lnh.fr
    "josep-folques-ortiz": ("Josep", "Folqués"),
    "federico-gimenez": ("Federico", "Giménez"),
    "asier-nieto-marcos": ("Asier", "Nieto"),
    "mate-sunjic": ("Mate", "Šunjić"),
    "theo-fradet": ("Théo", "Fradet"),
    "harun-hodzic": ("Harun", "Hodžić"),
    "mate-onodi-janoskuti": ("Máté", "Ónodi-Jánoskúti"),
    "remi-peyre": ("Rémi", "Peyre"),
    "gueric-vincent": ("Guéric", "Vincent"),
    "miljan-ivanovic": ("Miljan", "Ivanović"),
    "tobias-jorgensen": ("Tobias", "Jørgensen"),
    "igor-mandic": ("Igor", "Mandić"),
    "gautier-crepel": ("Gautier", "Crépel"),
    "diogo-de-abreu-oliveira": ("Diogo", "Oliveira"),
    "alejandro-romero-carreras": ("Alejandro", "Romero"),
    "timothe-riss": ("Timothé", "Riss"),
    "edmilson-araujo": ("Edmilson", "Araújo"),
    "edouard-kempf": ("Édouard", "Kempf"),
    "yvan-verin": ("Yvan", "Vérin"),
    "francisco-de-almeida-tavares": ("Francisco", "Tavares"),
    "nikola-matovic": ("Nikola", "Matović"),
    "milos-orbovic": ("Miloš", "Orbović"),
    "zoran-radic": ("Zoran", "Radić"),
    "antonio-areia": ("António", "Areia"),
    "fares-ghoul": ("Farès", "Ghoul"),
    "milos-mocevic": ("Miloš", "Močević"),
    "hanser-michel-rodriguez": ("Hanser Michel", "Rodríguez"),
    "tomas-simoes-valente-estevao-van-zeller": ("Tomás", "Van-Zeller"),
    "andre-filipe-garcias-jose": ("André", "José"),  # as in the club roster of sofascore.com (same post, age and height)
}

# Captains named by the squad tables of fr.wikipedia and still at the club.
CAPTAINS = {
    "luka-karabatic", "valentin-porte", "matej-hrstic", "queido-traore", "johannes-marescot", "gabriel-loesch",
    "teo-egermann", "quentin-minel", "jordan-allais",
}

def kit(shirt, number, pattern="plain", shirt2=None, accent=None, sleeves=None, shorts=None, socks=None, note=None):
    """A kit of docs/DATA.md, section 3, plus the colour of the sleeves and a note. None: not seen on any photo."""
    entry = {"shirt": shirt, "shirt2": shirt2, "accent": accent, "sleeves": sleeves or shirt, "shorts": shorts, "socks": socks,
             "number": number, "pattern": pattern}
    return {**entry, "note": note} if note else entry


# Clubs in December 2026.
#   coach    staff list of lnh.fr, checked with the press
#   hall     main hall, first one of the club page of lnh.fr (its capacity is read there)
#   colors   colours stated by the infobox of fr.wikipedia, main colour of the present shirt first
#   kits     seen on the official portraits and match photos of 2026-27 published by lnh.fr: the design is right, the
#            shade is a reading on a photo. gkAway: second shirt of the goalkeepers. third: other shirt worn this season.
BLACK, WHITE = "#17171a", "#ffffff"
CLUBS = {
    "psg": {
        "name": "Paris Saint-Germain Handball", "short": "Paris SG", "abbr": "PSG", "city": "Paris",
        "coach": "Stefan Madsen", "hall": ("Stade Pierre-de-Coubertin", "Paris"),
        "colors": ["#005096", "#d32a31", "#ffffff"],
        "kits": {
            "home": kit("#1440c0", WHITE, "center", "#c4101a", WHITE, shorts="#1440c0", socks=WHITE, note="red band edged with white"),
            "away": kit(WHITE, "#1c2145", "center", "#933573", "#1c2145", shorts=WHITE, socks=WHITE,
                        note="band from red to violet; number white on the band, navy to red on the back"),
            "gk": kit("#dd7a48", WHITE, "chevron", "#f3cd6c", note="thin zigzag lines"),
            "gkAway": kit("#02a072", WHITE, "chevron", "#a6e04a", note="thin zigzag lines"),
        },
    },
    "nantes": {
        "name": "HBC Nantes", "short": "Nantes", "abbr": "NAN", "city": "Nantes",
        "coach": "Grégory Cojean", "hall": ("H Arena", "Nantes"),
        "colors": ["#7a32a8", "#fee037", "#490533"],
        "kits": {
            "home": kit("#7a32a8", "#f7dc00", "gradient", "#a45bd4", "#f7dc00", shorts="#7a32a8", socks=WHITE, note="paint splashes, dark to light violet"),
            "away": kit(WHITE, "#1c1c20", "gradient", "#e6e8e4", "#1c1c20", shorts=WHITE, socks=WHITE, note="very light grey splashes"),
            "gk": kit("#f7db00", "#2f2f2f", accent="#2f2f2f", shorts=BLACK),
            "third": kit("#5a2a94", WHITE, "stripes", "#f7dc00", "#f7dc00", shorts="#5a2a94", socks=WHITE,
                         note="thin yellow pinstripes; big matches at Neodif XXL"),
        },
    },
    "montpellier": {
        "name": "Montpellier Handball", "short": "Montpellier", "abbr": "MHB", "city": "Montpellier",
        "coach": "Érick Mathé", "hall": ("FDI Stadium", "Montpellier"),
        "colors": ["#004080", "#ffffff", "#6eb0ec"],
        "kits": {
            "home": kit("#283757", WHITE, accent="#659cd5", shorts="#283757", socks=BLACK, note="sky blue cuffs and hems"),
            "away": kit(WHITE, "#dc6d07", accent="#dc6d07", shorts=WHITE, socks=BLACK, note="orange cuffs"),
            "gk": kit("#f18e4a", WHITE, shorts=BLACK),
            "gkAway": kit("#dc9fc4", WHITE, accent="#c4418f", shorts=BLACK),
            "third": kit("#5a343f", WHITE, "stripes", "#4c2b35", WHITE, shorts="#4c2b35", socks=BLACK, note="burgundy, tone on tone pinstripes, white cuffs"),
        },
    },
    "limoges": {
        "name": "Limoges Handball", "short": "Limoges", "abbr": "LIM", "city": "Limoges",
        "coach": "Alberto Entrerríos", "hall": ("Palais des sports de Beaublanc", "Limoges"),
        "colors": ["#174485", "#f23436", "#ffffff"],
        "kits": {
            "home": kit("#0a5c9e", WHITE, "gradient", "#0d161f", "#d5575e", shorts="#0d1117", socks=WHITE,
                        note="marbled all over: blue, black and salmon red swirls"),
            "away": None,
            "gk": kit("#fc3e3b", WHITE, "sides", "#322a3c", shorts=BLACK),
            "gkAway": kit("#5fb0b4", WHITE, shorts=BLACK),
        },
    },
    "chambery": {
        "name": "Chambéry Savoie Mont-Blanc Handball", "short": "Chambéry", "abbr": "CHY", "city": "Chambéry",
        "coach": "Asier Antonio", "hall": ("Le Phare Grand Chambéry", "Chambéry"),
        "colors": ["#212123", "#f6dc12", "#ffffff"],
        "kits": {
            "home": kit("#232427", WHITE, "plain", "#ecd80e", "#ecd80e", shorts="#1c1e23", socks=BLACK, note="yellow graffiti lines all over the shirt"),
            "away": kit(WHITE, BLACK, "sides", BLACK, "#ecd80e", sleeves="#2a2a2c", shorts=WHITE, socks=WHITE,
                        note="sleeves covered with black and white drawings"),
            "gk": kit("#fce0e2", "#1c1c1e", "gradient", "#fbbdbb", shorts=BLACK),
            "gkAway": kit("#17a035", WHITE, shorts=BLACK),
        },
    },
    "saint-raphael": {
        "name": "Saint-Raphaël Var Handball", "short": "Saint-Raphaël", "abbr": "SRA", "city": "Saint-Raphaël",
        "coach": "Benjamin Braux", "hall": ("Palais des sports Jean-François-Krakowski", "Saint-Raphaël"),
        "colors": ["#152848", "#f3d211", "#e64a48"],
        "kits": {
            "home": kit("#114785", "#ffda61", accent="#e64a48", shorts="#114785", socks=WHITE, note="thin yellow drawings, red cuffs and hems"),
            "away": kit(WHITE, "#7b2238", accent="#e3b24a", note="black and yellow collar"),
            "gk": kit("#ebb037", "#1e2323", shorts=BLACK),
        },
    },
    "toulouse": {
        "name": "Fenix Toulouse Handball", "short": "Toulouse", "abbr": "TOU", "city": "Toulouse",
        "coach": "Danijel Anđelković", "hall": ("Palais des sports André-Brouat", "Toulouse"),
        "colors": ["#0f3e5a", "#ffffff", "#109eda"],
        "kits": {
            "home": kit(WHITE, "#244963", "stripes", "#dfe6ec", "#109eda", shorts=WHITE, socks=WHITE,
                        note="thin navy (#26527a) pinstripes, shirt2 is their blend with white; navy and sky blue cuffs"),
            "away": None,
            "gk": kit("#ed1a7f", WHITE, accent="#31486c"),
        },
    },
    "tremblay": {
        "name": "Tremblay Handball", "short": "Tremblay", "abbr": "TRE", "city": "Tremblay-en-France",
        "coach": "Chérif Hamani", "hall": ("Palais des sports", "Tremblay-en-France"),
        "colors": ["#0837af", "#fad600", "#ffffff"],
        "kits": {
            "home": kit("#0a49d4", "#f9b842", "stripes", "#011e60", "#f9b842", shorts="#0a49d4",
                        note="navy pinstripes and thin light blue waves; three yellow stripes on the shoulders"),
            "away": kit(WHITE, "#0b5fc6", accent="#f3ad2c", shorts=WHITE, socks=WHITE, note="blue and yellow shoulder stripes"),
            "gk": kit("#f0a034", "#16223f", accent="#16223f"),
        },
    },
    "aix": {
        "name": "Provence Aix Université Club", "short": "Aix", "abbr": "AIX", "city": "Aix-en-Provence",
        "coach": "Eduard Fernández Roura", "hall": ("Arena du Pays d'Aix", "Aix-en-Provence"),
        "colors": ["#1a222d", "#b59c64", "#ffffff"],
        "kits": {
            "home": kit("#1a2027", WHITE, "sides", "#c4ae80", "#e20f0d", shorts="#14181e", socks=BLACK,
                        note="gold sides and shoulder stripes, red and yellow cuffs"),
            "away": kit(WHITE, "#221c19", accent="#c4ae80", shorts=WHITE, socks=WHITE, note="gold shoulder stripes"),
            "gk": kit("#78bdf2", WHITE),
        },
    },
    "cesson-rennes": {
        "name": "Cesson Rennes Métropole HB", "short": "Cesson-Rennes", "abbr": "CES", "city": "Cesson-Sévigné",
        "coach": "Yann Lemaire", "hall": ("Glaz Arena", "Cesson-Sévigné"),
        "colors": ["#141944", "#f881a7", "#ffffff"],
        "kits": {
            "home": kit("#1f2252", WHITE, "plain", WHITE, "#f881a7", shorts="#1a1b2c", socks=WHITE,
                        note="five thin white hoops, only at the bottom of the shirt"),
            "away": kit(WHITE, "#17255f", "shoulders", "#fa8ac5", "#17255f", shorts=WHITE),
            "gk": kit("#ff4582", WHITE, shorts=BLACK),
            "gkAway": kit("#86d238", BLACK, shorts=BLACK),
        },
    },
    "nimes": {
        "name": "USAM Nîmes Gard", "short": "Nîmes", "abbr": "NIM", "city": "Nîmes",
        "coach": "Guillaume Saurina", "hall": ("Le Parnasse", "Nîmes"),
        "colors": ["#2b982d", "#ffffff", "#2b2826"],
        "kits": {
            "home": kit("#62ae56", "#1c211b", "shoulders", "#2b2826", "#2b2826", sleeves="#2b2826", shorts="#62ae56", socks=BLACK),
            "away": kit(WHITE, "#0a4a42", "shoulders", "#0a4a42", "#0a4a42", sleeves="#0a4a42", shorts=WHITE, socks=WHITE),
            "gk": kit("#e4f776", "#1c211b", shorts="#1c211b"),
        },
    },
    "selestat": {
        "name": "Sélestat Alsace Handball", "short": "Sélestat", "abbr": "SEL", "city": "Sélestat",
        "coach": "Laurent Busselier", "hall": ("Centre sportif intercommunal", "Sélestat"),
        "colors": ["#57007f", "#ffa000", "#ffffff"],
        "kits": {
            "home": kit("#5440a8", WHITE, accent="#fe8c41", shorts="#5440a8", socks=WHITE, note="orange cuffs and hems"),
            "away": kit(WHITE, "#14304a", accent="#fe8c41", shorts=WHITE, socks=WHITE, note="orange cuffs and hems"),
            "gk": kit("#fea85c", "#433775", accent=WHITE, shorts=BLACK),
        },
    },
    "dunkerque": {
        "name": "Dunkerque Handball Grand Littoral", "short": "Dunkerque", "abbr": "DUN", "city": "Dunkerque",
        "coach": "Yohann Delattre", "hall": ("Stades de Flandres", "Dunkerque"),
        "colors": ["#1a1b29", "#deb935", "#195ec3"],
        "kits": {
            "home": kit("#20222c", WHITE, "sash", "#1a56b9", "#1a56b9", shorts="#1c1e25", note="blue light trails across the shirt"),
            "away": kit(WHITE, "#10224c", accent="#10224c", shorts=WHITE, socks=WHITE),
            "gk": kit("#e5b37f", WHITE, shorts=BLACK),
            "gkAway": kit("#3fa3a8", WHITE, shorts=BLACK),
        },
    },
    "chartres": {
        "name": "C'Chartres Métropole Handball", "short": "Chartres", "abbr": "CHA", "city": "Chartres",
        "coach": "Thierry Anti", "hall": ("Le Colisée", "Chartres"),
        "colors": ["#1f224f", "#96c6ea", "#ffffff"],
        "kits": {
            "home": kit("#2b3b7c", WHITE, "shoulders", "#4ca4df", "#68baf6", sleeves="#3f78b4", shorts="#2b3b7c",
                        note="stained glass drawings on the shoulders and sleeves"),
            "away": kit(WHITE, "#1f2c5e", accent="#a9d6f2", sleeves="#e2f1fb", shorts=WHITE, socks=WHITE),
            "gk": kit("#fb0230", WHITE),
        },
    },
    "saran": {
        "name": "Saran Loiret Handball", "short": "Saran", "abbr": "SAR", "city": "Saran",
        "coach": "Luís Cruz", "hall": ("Palais des sports Jean-Ros", "Orléans"),
        "colors": ["#0565c0", "#ccb43d", "#000b37"],
        "kits": {
            "home": kit("#0159b5", WHITE, "center", "#01377f", WHITE),
            "away": kit(WHITE, "#1c2a3c", "stripes", "#f3ead8", "#e6b04a", shorts=WHITE, socks=WHITE,
                        note="thin gold pinstripes, shirt2 is their blend with white; gold cuffs"),
            "gk": kit("#efbe45", "#5f2565", "sides", "#732e81", "#d52d38"),
        },
    },
    "caen": {
        "name": "Caen Handball", "short": "Caen", "abbr": "CAE", "city": "Caen",
        "coach": "Sébastien Quintallet", "hall": ("Palais des sports Caen la Mer", "Caen"),
        "colors": ["#d90404", "#f4cd2a", "#000000"],
        "kits": {
            "home": kit("#e00511", "#fed602", "sides", "#f9be00", "#f9be00", sleeves="#e00511", shorts="#c0060f", socks=WHITE,
                        note="yellow drawing of a Viking from the belly to one side"),
            "away": None,
            "gk": kit("#fdb301", "#ff3e30", accent="#f95e26", shorts=BLACK),
        },
    },
}

# --------------------------------------------------------------------------- data/raw/lnh.json

ORDER = ["GK", "LW", "LB", "CB", "RB", "RW", "PV"]
URLS = [
    LNH + "daikin-starligue/clubs", LNH + "daikin-starligue/classement", LNH + "proligue/classement",
    LNH + "daikin-starligue/stats/joueurs", LNH + "daikin-starligue/stats/gardiens", LNH + "daikin-starligue/news",
    *("https://fr.wikipedia.org/wiki/" + urllib.parse.quote(t.replace(" ", "_")) for t in (WIKI_SEASON, *WIKI_CLUBS.values())),
    "https://de.wikipedia.org/", "https://en.wikipedia.org/",
    "https://www.ihf.info/sites/default/files/competitions/7056e0a8-af84-4726-82cd-026a1e3a0562/pdf/Provisional/BEL.pdf",
]
NOTES = [
    "Squads as shown by lnh.fr on 2026-12-22: professionals, plus training centre players (academy: true) with 30 minutes or more "
    "in the league in 2026-27. Players who left during the season are not listed.",
    "index = 'score LNH moyen' of the player page: average of the official marks over the match sheets. detail.indexTotal = their sum. "
    "The league does not publish its formula; blocks are not part of it.",
    "matches = match sheets of the competition (a goalkeeper who stayed on the bench counts); detail.played = matches with playing "
    "time; detail.minutes = playing time of the season; detail.minutesPerMatch = minutes / matches.",
    "comp is starligue or proligue (second division). A player without any line for a season was not in these two leagues.",
    "The statistics are sums of the match sheets. They are equal to the public tables, except blocks, which the totals of the site "
    "count wrongly.",
    "Goalkeepers: saves / (saves + detail.conceded) = savePct; savesOn7m = saves on 7 m throws out of detail.sevenFaced. Their own "
    "7 m goals and blocks are not published: null.",
    "Field players: detail.sevenWon = 7 m throws won, detail.stops = 'neutralisations' (attacks stopped by a legal foul), "
    "detail.twoMinWon = 2-minute suspensions won.",
    "hand is null when no source states it. nat = senior national team when it differs from the nationality printed by lnh.fr.",
    "caps and natGoals come from Wikipedia (record with the most caps among fr, de and en) and can be some months old.",
    "full = full name printed by the league, when it differs. Another source can use it: join on club and birth date.",
    "photo = official portrait of the season, a hint for skin, hair and beard only (copyright of the league: do not redistribute).",
    "kits were read on photos of the season 2026-27: the design is right, the shades are approximate. null = never seen.",
]


def total(rows, label):
    return sum(number(row.get(label)) or 0 for row in rows)


def total_pair(rows, label):
    """Sums of the two sides of '4 / 8'."""
    pairs = [pair(row.get(label)) for row in rows]
    return sum(a or 0 for a, _ in pairs), sum(b or 0 for _, b in pairs)


def stat_line(ident, slug, season, univers):
    """One line of `stats`: sums of the match sheets (the totals printed by the site are wrong for blocks only)."""
    try:
        tab = season_tab(ident, slug, season, univers)
    except Missing:
        return None
    # without any match in this competition the site answers with the sum of the other competitions
    if tab["selected"].get("univers") != UNIVERS[univers] or not tab["rows"]:
        return None
    rows = tab["rows"]
    keeper = "total arrêts" in rows[0]
    played = [seconds(row.get("Temps jeu")) or 0 for row in rows]
    goals, shots = total_pair(rows, "buts" if keeper else "total buts")
    seven_goals, seven_shots = total_pair(rows, "buts jet de 7 mètres")
    saves, faced = total_pair(rows, "total arrêts")
    seven_saves, seven_faced = total_pair(rows, "arrêts jet de 7 mètres")
    line = {
        "season": season, "comp": univers, "matches": len(rows), "goals": goals, "shots": shots,
        "sevenGoals": None if keeper else seven_goals, "sevenShots": None if keeper else seven_shots,
        "assists": total(rows, "dernière passe"), "turnovers": total(rows, "pertes balles"),
        "steals": total(rows, "ballons récupérés *"), "blocks": None if keeper else total(rows, "tirs adverses contrés"),
        "twoMin": total(rows, "2 min"),
        "saves": saves if keeper else None, "savePct": round(100 * saves / faced, 1) if keeper and faced else None,
        "savesOn7m": seven_saves if keeper else None,
        "index": number(tab["totals"].get("scores LNH moyen")), "indexName": "Score LNH",
        "detail": {
            "minutes": round(sum(played) / 60), "played": sum(1 for p in played if p),
            "minutesPerMatch": round(sum(played) / 60 / len(rows), 1),
            "indexTotal": round(sum(number(row.get("score LNH")) or 0 for row in rows), 1),
            "twoMinWon": total(rows, "2 min provoquées"), "yellow": total(rows, "avert."),
            "red": sum(1 for row in rows if row.get("disq.", "").upper() not in ("", "0", "NON")),
        },
    }
    if keeper:
        line["detail"].update({"conceded": faced - saves, "shotsFaced": faced, "sevenFaced": seven_faced})
    else:
        line["detail"].update({"sevenWon": total(rows, "jets de 7 mètres provoqués"), "stops": total(rows, "neutralisations")})
    return line


def between(value, low, high):
    return value if value is not None and low <= value <= high else None


def build_player(player, pages):
    """One entry of `players`. pages: {lang: Wikipedia page}"""
    slug = player["slug"]
    page, fix = player_page(slug), FIXES.get(slug, {})
    info = page["info"]
    ident = page["id"] or player["id"]
    boxes = {lang: wiki_box(lang, p) for lang, p in pages.items()}
    full = f"{nice(player['first'])} {nice(player['last'])}"
    first, last = NAMES.get(slug) or (nice(player["first"]), nice(player["last"]))
    position = fix.get("pos") or POSITIONS[player["pos"]]
    others = [code for lang in LANGS if lang in boxes for code in wiki_positions(lang, boxes[lang])]
    hands = [hand for lang in LANGS if lang in pages for hand in [wiki_hand(lang, pages[lang])] if hand]
    records = [r for lang in LANGS if lang in boxes for r in [wiki_caps(lang, boxes[lang])] if r]
    best = max(records, key=lambda r: (r[1], r[2] or 0), default=(None, None, None))
    born = "-".join(reversed(info["Né le"].split("/"))) if info.get("Né le") else None
    shirt = player["num"] if player["num"] is not None else page["num"]
    entry = {
        "first": first, "last": last,
        "num": between(shirt, 1, 99),  # 100 is what the site prints for "not given yet"
        "nat": NATIONAL_TEAMS.get(slug) or fix.get("nat") or COUNTRIES.get(info.get("Nationalité")),
        "pos": position,
        "pos2": [] if position == "GK" else [code for code in dict.fromkeys(others) if code not in (position, "GK")],
        "hand": max(set(hands), key=hands.count) if hands else None,
        "born": fix.get("born") or born,
        "height": fix.get("height") or between(number(info.get("Taille")), 160, 220),
        "weight": fix.get("weight") or between(number(info.get("Poids")), 55, 150),
        "caps": best[1], "natGoals": best[2],
        "stats": [line for season in SEASONS for univers in UNIVERS for line in [stat_line(ident, slug, season, univers)] if line],
    }
    if slug in CAPTAINS:
        entry["captain"] = True
    if fold(full) != fold(f"{first} {last}"):
        entry["full"] = full
    if not player["pro"]:
        entry["academy"] = True
    if player["photo"]:
        entry["photo"] = player["photo"]
    return entry


def season_record(team_id, season):
    """Rank, points and goals of a club, in the StarLigue or, for a promoted club, in the Proligue."""
    for univers in UNIVERS:
        for rank, row in enumerate(standings(univers, season), 1):
            if row["slug"] == TEAMS[team_id][0]:
                points, played, won, lost, drawn, scored, conceded = (number(cell) for cell in row["cells"][2:9])
                return {"rank": rank, "comp": univers, "played": played, "points": points, "won": won, "drawn": drawn, "lost": lost,
                        "goalsFor": scored, "goalsAgainst": conceded}
    return None


def build():
    index, teams = wiki_index(), []
    for team_id, players in kept_players().items():
        club = CLUBS[team_id]
        entries = [build_player(player, index[player["slug"]]["pages"]) for player in players]
        teams.append({
            "id": team_id, "name": club["name"], "short": club["short"], "abbr": club["abbr"], "kind": "club", "country": "FRA",
            "city": club["city"], "coach": club["coach"],
            "arena": {"name": club["hall"][0], "city": club["hall"][1], "capacity": number(team_page(team_id)["halls"][0][-1])},
            "colors": club["colors"], "kits": club["kits"],
            "lastSeason": season_record(team_id, "2025-26"), "thisSeason": season_record(team_id, "2026-27"),
            "players": sorted(entries, key=lambda p: (ORDER.index(p["pos"]), p["num"] or 100, p["last"])),
        })
    data = {"source": "lnh", "fetchedAt": FETCHED_AT, "urls": URLS, "notes": NOTES, "teams": teams}
    problems = check(teams)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    log(f"{OUT}: {len(teams)} teams, {sum(len(t['players']) for t in teams)} players, {len(problems)} problems")
    return 1 if problems else 0


def check(teams):
    """Rules of docs/DATA.md and plausibility. Prints the coverage, returns the list of broken rules."""
    problems, players = [], [(team, player) for team in teams for player in team["players"]]

    def rule(ok, *what):
        if not ok:
            problems.append(" ".join(map(str, what)))
            log("  PROBLEM", problems[-1])

    rule([t["id"] for t in teams] == list(TEAMS), "teams")
    rule(len({t["abbr"] for t in teams}) == len(teams), "abbreviations are not unique")
    for team in teams:
        squad_, name = team["players"], team["id"]
        rule(re.fullmatch(r"[A-Z]{3}", team["abbr"]) and len(team["short"]) <= 14, name, "short name")
        rule(14 <= len(squad_) <= 20, name, "has", len(squad_), "players")
        rule(sum(p["pos"] == "GK" for p in squad_) >= 2, name, "has less than two goalkeepers")
        rule({p["pos"] for p in squad_} == set(ORDER), name, "has nobody at", set(ORDER) - {p["pos"] for p in squad_})
        numbers = [p["num"] for p in squad_ if p["num"]]
        rule(len(numbers) == len(set(numbers)), name, "same shirt number twice", {n for n in numbers if numbers.count(n) > 1})
        rule(team["lastSeason"] and team["thisSeason"] and team["arena"]["capacity"], name, "standings or arena")
        for season in ("lastSeason", "thisSeason"):
            r = team[season]
            rule(r["won"] + r["drawn"] + r["lost"] == r["played"] and 2 * r["won"] + r["drawn"] == r["points"], name, season, r)
    rule(len({(p["last"], p["born"]) for _, p in players}) == len(players), "same player twice")
    for team, p in players:
        who = f"{team['id']} {p['first']} {p['last']}:"
        rule(p["nat"] in COUNTRIES.values() or p["nat"] == "CPV", who, "country", p["nat"])
        rule(set(p["pos2"]) <= set(ORDER) and p["hand"] in ("L", "R", None), who, p["pos2"], p["hand"])
        rule(p["born"] and "1980" < p["born"] < "2010", who, "born", p["born"])
        rule(p["height"] is None or 165 <= p["height"] <= 215, who, "height", p["height"])
        rule(p["weight"] is None or 60 <= p["weight"] <= 135, who, "weight", p["weight"])
        rule(not re.search(r"[A-ZÀ-Þ]{3}|\d|^[a-z]", p["first"] + p["last"]), who, "spelling")
        for s in p["stats"]:
            what = f"{who} {s['season']} {s['comp']}"
            rule(s["goals"] <= s["shots"] and (s["sevenGoals"] or 0) <= (s["sevenShots"] or 0) <= s["shots"], what, "goals")
            rule(s["matches"] <= 36 and s["detail"]["minutes"] <= 60 * s["matches"], what, "matches or minutes")
            rule(s["index"] is not None and abs(s["index"] - s["detail"]["indexTotal"] / s["matches"]) < 0.06, what, "index", s["index"])
            rule((p["pos"] == "GK") == (s["saves"] is not None), what, "is this a goalkeeper?")

    def share(title, test):
        count = sum(bool(test(p)) for _, p in players)
        log(f"  {title:32s} {count:3d} / {len(players)} = {100 * count / len(players):.0f} %")

    for field in ("num", "nat", "born", "height", "weight", "hand", "caps", "photo"):
        share(field, lambda p, field=field: p.get(field) is not None)
    for season in SEASONS:
        for univers in UNIVERS:
            share(f"Score LNH {season} {univers}", lambda p, s=season, u=univers: any(x["season"] == s and x["comp"] == u for x in p["stats"]))
    share("Score LNH, any season", lambda p: p["stats"])
    log("  no index at all:", ", ".join(f"{p['first']} {p['last']} ({t['id']})" for t, p in players if not p["stats"]))
    return problems


# --------------------------------------------------------------------------- main


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--stage", choices=["all", "lnh", "wiki", "build"], default="all")
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    HTTP.offline = args.offline
    if args.stage in ("all", "lnh"):
        download_lnh()
    if args.stage in ("all", "wiki"):
        download_wiki()
    return build() if args.stage in ("all", "build") else 0


if __name__ == "__main__":
    sys.exit(main())
