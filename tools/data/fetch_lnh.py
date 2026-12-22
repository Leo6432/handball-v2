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
  www.lnh.fr         squads, shirt numbers, birth dates, heights, weights, statistics,
                     official index "Score LNH", arenas, standings
  *.wikipedia.org    accents in names, throwing hand, national team caps, club colours, coaches
"""

from __future__ import annotations

import argparse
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
            picture = re.search(r"-(\d+)-\d+\.\w+\)", str(card.select_one(".col-picture")))
            players.append({
                "slug": slug,
                "id": picture.group(1) if picture else None,
                "first": " ".join(words[:cut]),
                "last": " ".join(words[cut:]),
                "num": number(text(card.select_one(".number"))),
                "pos": role,
                "pro": "professionnelle" in title.lower(),
                "section": title,
            })
    return staff, players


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


def same_name(player, title):
    """True if a page title and a league name share the family name ('Ian Tarrafeta' = 'Ian TARRAFETA SERRANO')."""
    title = re.sub(r"\s*\(.*\)$", "", title)
    ours = {fold(w) for w in re.split(r"[\s-]+", f"{player['first']} {player['last']}") if len(fold(w)) > 2}
    theirs = {fold(w) for w in re.split(r"[\s-]+", title) if len(fold(w)) > 2}
    return len(ours & theirs) >= 2 or fold(title) == fold(f"{player['first']} {player['last']}")


def wiki_titles(player, line, extra):
    """Titles worth asking for: the link of the club page, the plain name, links seen on foreign club pages."""
    name = nice(f"{player['first']} {player['last']}")
    first, last = nice(player["first"]).split(), nice(player["last"]).split()
    short = f"{first[0]} {last[0]}" if first and len(last) > 1 and len(last[0]) > 3 else None
    return [t for t in dict.fromkeys([line and line["title"], name, short, *extra]) if t]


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


if __name__ == "__main__":
    main()
