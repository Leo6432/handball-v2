#!/usr/bin/env python3
"""Source "hbl": the 18 clubs of the German Handball-Bundesliga 2026-27.

Writes data/raw/hbl.json (schema: docs/DATA.md, section 2).

    python3 -I tools/data/fetch_hbl.py                 # everything, cache first
    python3 -I tools/data/fetch_hbl.py --stage hbl     # only download www.opel-hbl.de
    python3 -I tools/data/fetch_hbl.py --stage wiki    # only download Wikipedia
    python3 -I tools/data/fetch_hbl.py --stage build   # only build the JSON file
    python3 -I tools/data/fetch_hbl.py --offline       # never touch the network

Every answer is cached under $HANDBALL_CACHE/hbl/, so a second run needs no network.

Sources
  www.opel-hbl.de    official site: squads, shirt numbers, birth dates, heights, weights, coaches,
                     arenas, standings, season statistics and the official index
                     (Handball Performance Index, HPI)
  de.wikipedia.org   throwing hand, other positions, national team caps, accents in names, captains,
                     colours of the shirts

Fields added to the schema of docs/DATA.md
  team    kits         colours of the real shirt, sleeves and shorts, home and away
          thisSeason   rank, matches played and points on the day of the download
          lastSeason   promoted clubs: rank is null, rankInComp is the rank in the second division (hbl2)
  player  captain      true for the captains named in the club article (some clubs name several)
          bothHands    true for a player who throws with both hands ("hand" is then the main one)
  stats   index        mean HPI of the matches that have one, about 60 (weak) to 90 (best). The index of
                       hbl2 has its own scale: it compares a player with the second division.
          detail       ratedMatches, trackedMatches   matches with an index, with tracking data
                       minutesPerMatch, metresPerMinute, speed (km/h)   medians per match
                       topSpeed (km/h)   best of the season, 2026-27 only
                       goalsByZone [goals, throws], sevenWon, stops   field players
                       savesByZone [saves, shots on goal], conceded   goalkeepers
"""

from __future__ import annotations

import argparse
import collections
import difflib
import functools
import gzip
import hashlib
import json
import os
import random
import re
import statistics
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "raw" / "hbl.json"
CACHE = Path(os.environ.get("HANDBALL_CACHE", "/tmp/claude-0/s/692326871268/scratchpad/cache")) / "hbl"
USER_AGENT = "handball-game-research/1.0"
FETCHED_AT = "2026-12-22"

API = "https://www.opel-hbl.de/api/synergy/"
COMPETITIONS = {
    "hbl": "4c445e5c-3956-11ef-9d0e-b74f5c057367",
    "hbl2": "4c5a3af0-3956-11ef-9b6c-b74f5c057367",
}
# (season, competition) -> season id on the official site
SEASONS = {
    ("2026-27", "hbl"): "c4a3125f-79f2-11f1-9a19-5f7c8c2ed877",
    ("2025-26", "hbl"): "b23932f0-5ca5-11f0-a95f-55240abd96d4",
    ("2025-26", "hbl2"): "3b14bdd0-5ca9-11f0-ab4e-07cdd3de1d0b",
}
CURRENT = ("2026-27", "hbl")

# id used by the game -> (club id on the official site, article on de.wikipedia.org)
CLUBS = {
    "magdeburg": ("fe848316-3952-11ef-8185-af5c55c3771d", "SC Magdeburg (Handball)"),
    "fuchse-berlin": ("fe7bdd16-3952-11ef-b585-af5c55c3771d", "Füchse Berlin"),
    "flensburg": ("fe88f93b-3952-11ef-aa5d-af5c55c3771d", "SG Flensburg-Handewitt"),
    "gummersbach": ("fe911367-3952-11ef-9131-af5c55c3771d", "VfL Gummersbach"),
    "lemgo": ("fe99a935-3952-11ef-9dd4-af5c55c3771d", "TBV Lemgo"),
    "kiel": ("febf038e-3952-11ef-b7c2-af5c55c3771d", "THW Kiel"),
    "melsungen": ("feb41b46-3952-11ef-9df6-af5c55c3771d", "MT Melsungen"),
    "rhein-neckar-lowen": ("fe80598a-3952-11ef-914c-af5c55c3771d", "Rhein-Neckar Löwen"),
    "goppingen": ("fea4237d-3952-11ef-9fcd-af5c55c3771d", "Frisch Auf Göppingen"),
    "hamburg": ("0045fbc4-3953-11ef-a217-af5c55c3771d", "Handball Club Hamburg"),
    "hannover-burgdorf": ("fea93a14-3952-11ef-a7e0-af5c55c3771d", "TSV Hannover-Burgdorf"),
    "stuttgart": ("febb3114-3952-11ef-b6f7-af5c55c3771d", "TV Bittenfeld"),
    "bergischer-hc": ("feb06aa9-3952-11ef-ada1-af5c55c3771d", "Bergischer HC"),
    "eisenach": ("fef51771-3952-11ef-97b4-af5c55c3771d", "ThSV Eisenach"),
    "erlangen": ("fe8d1885-3952-11ef-9130-af5c55c3771d", "HC Erlangen"),
    "wetzlar": ("fe73c376-3952-11ef-8a18-af5c55c3771d", "HSG Wetzlar"),
    "balingen-weilstetten": ("fe94eb8c-3952-11ef-bf8a-af5c55c3771d", "HBW Balingen-Weilstetten"),
    "bietigheim": ("ff49c9b8-3952-11ef-b8c6-af5c55c3771d", "SG BBM Bietigheim"),
}


# --------------------------------------------------------------------------------------------
# Download: cache first, one request per second and per host, back off on HTTP 429
# --------------------------------------------------------------------------------------------

OFFLINE = False
_last_request: dict[str, float] = {}


class Missing(Exception):
    """The answer is neither in the cache nor on the server."""


def cache_path(url: str) -> Path:
    parts = urllib.parse.urlsplit(url)
    readable = re.sub(r"[^A-Za-z0-9]+", "-", parts.path).strip("-")[-60:]
    return CACHE / parts.hostname / f"{readable}-{hashlib.sha1(url.encode()).hexdigest()[:12]}.json"


def fold(text: str) -> str:
    """Lower case without accents, used to compare names."""
    text = text.translate(str.maketrans({"ø": "o", "Ø": "O", "đ": "d", "Đ": "D", "ł": "l", "Ł": "L", "ß": "ss",
                                         "æ": "ae", "Æ": "Ae", "œ": "oe", "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th",
                                         "ı": "i", "’": "'", "`": "'"}))
    text = unicodedata.normalize("NFKD", text)
    return "".join(c for c in text if not unicodedata.combining(c)).lower()


def get_json(url: str, delay: float = 1.0) -> dict | list:
    """Same as request_json, through the cache."""
    path = cache_path(url)
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    if OFFLINE:
        raise Missing(url)
    data = request_json(url, delay)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return data


def request_json(url: str, delay: float = 1.0) -> dict | list:
    host = urllib.parse.urlsplit(url).hostname
    wait = 8.0
    for attempt in range(9):
        pause = _last_request.get(host, 0) + delay - time.monotonic()
        if pause > 0:
            time.sleep(pause)
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json",
                                                       "Accept-Encoding": "gzip"})
        try:
            with urllib.request.urlopen(request, timeout=90) as answer:
                body = answer.read()
                if answer.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
            _last_request[host] = time.monotonic()
            data = json.loads(body)
        except urllib.error.HTTPError as error:
            _last_request[host] = time.monotonic()
            if error.code in (400, 404):
                raise Missing(f"HTTP {error.code} {url}") from None
            retry_after = error.headers.get("Retry-After", "")
            pause = max(wait, float(retry_after) + 2 if retry_after.isdigit() else 0)
            print(f"  HTTP {error.code}, new try in {pause:.0f} s: {url[:110]}", flush=True)
        except (urllib.error.URLError, TimeoutError, ConnectionError, EOFError, gzip.BadGzipFile,
                json.JSONDecodeError) as error:
            _last_request[host] = time.monotonic()
            pause = wait
            print(f"  {type(error).__name__}, new try in {pause:.0f} s: {url[:110]}", flush=True)
        else:
            return data
        time.sleep(pause + random.uniform(0, 3))
        wait = min(wait * 1.7, 90)
    raise Missing(url)


def api(route: str, **params: str) -> dict | list:
    return get_json(API + route + "?" + urllib.parse.urlencode(params))


# --------------------------------------------------------------------------------------------
# Wikipedia: up to 50 articles per request, one cache file per article
# --------------------------------------------------------------------------------------------

WIKI_BATCH = 40


def wiki_cache(title: str, lang: str = "de") -> Path:
    readable = re.sub(r"[^A-Za-z0-9]+", "-", fold(title)).strip("-")[:60]
    return CACHE / f"{lang}.wikipedia.org" / f"{readable}-{hashlib.sha1(title.encode()).hexdigest()[:10]}.json"


def wiki_pages(titles: list[str], lang: str = "de") -> dict[str, dict]:
    """Requested title -> {"title", "timestamp", "text"}; "text" is None when the article does not exist."""
    titles = sorted({title.replace("_", " ").strip() for title in titles if title})
    missing = [title for title in titles if not wiki_cache(title, lang).exists()]
    if missing and OFFLINE:
        print(f"  offline: {len(missing)} Wikipedia articles are not in the cache", flush=True)
        missing = []
    for start in range(0, len(missing), WIKI_BATCH):
        batch = missing[start:start + WIKI_BATCH]
        query = {
            "action": "query", "prop": "revisions", "rvprop": "content|timestamp", "rvslots": "main",
            "redirects": "1", "format": "json", "formatversion": "2", "titles": "|".join(batch),
        }
        pages, renamed, more = {}, {}, {}
        while True:
            url = f"https://{lang}.wikipedia.org/w/api.php?" + urllib.parse.urlencode({**query, **more})
            answer = request_json(url, delay=2.0)
            result = answer.get("query", {})
            for step in ("normalized", "converted", "redirects"):
                for move in result.get(step, []):
                    renamed[move["from"]] = move["to"]
            for page in result.get("pages", []):
                if page.get("revisions"):
                    revision = page["revisions"][0]
                    pages[page["title"]] = {"title": page["title"], "timestamp": revision["timestamp"],
                                            "text": revision["slots"]["main"]["content"]}
                elif page.get("missing") or page.get("invalid"):
                    pages[page["title"]] = {"title": page["title"], "timestamp": None, "text": None}
            more = answer.get("continue", {})
            if not more:
                break
        for title in batch:
            target, hops = title, 0
            while target in renamed and hops < 5:
                target, hops = renamed[target], hops + 1
            if target in pages:
                path = wiki_cache(title, lang)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(pages[target], ensure_ascii=False), encoding="utf-8")
        print(f"  {lang}.wikipedia.org {min(start + WIKI_BATCH, len(missing))}/{len(missing)}", flush=True)
    return {title: json.loads(wiki_cache(title, lang).read_text(encoding="utf-8"))
            for title in titles if wiki_cache(title, lang).exists()}


MONTHS = {name: number for number, name in enumerate(
    ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober",
     "november", "dezember"], start=1)}
MONTHS["jänner"] = 1

WIKI_POSITIONS = {"TW": "GK", "LA": "LW", "RL": "LB", "RM": "CB", "RR": "RB", "RA": "RW", "KM": "PV", "KL": "PV"}
WIKI_POSITION_WORDS = [
    (r"\btor(wart|hüter)?\b", "GK"), (r"links(außen|aussen)", "LW"), (r"rechts(außen|aussen)", "RW"),
    (r"rückraum\s*links", "LB"), (r"rückraum\s*mitte", "CB"), (r"rückraum\s*rechts", "RB"),
    (r"kreis", "PV"),
]
# Links that are not the player himself in the row of a squad table.
NOT_A_PLAYER = re.compile(r"^(Datei:|File:|Bild:|Kategorie:)|torwart|torhüter|spieler$|\(Handball\)$|spieler \(Handball\)$",
                          re.IGNORECASE)


def wiki_clean(text: str) -> str:
    """Drop comments, references and file links."""
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text = re.sub(r"<ref[^>/]*/>", "", text)
    text = re.sub(r"<ref[^>]*>.*?</ref>", "", text, flags=re.S)
    return text.replace("&nbsp;", " ")


def wiki_plain(text: str) -> str:
    """Readable text of a short piece of wikitext."""
    text = wiki_clean(text)
    text = re.sub(r"\{\{0\|?[^}]*\}\}", "", text)
    text = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]", r"\1", text)
    text = re.sub(r"\{\{[^{}]*\}\}", "", text)
    text = re.sub(r"<[^>]+>|''+", "", text)
    return re.sub(r"\s+", " ", text).strip()


def wiki_date(text: str) -> str | None:
    """First full date of a text, as YYYY-MM-DD."""
    match = re.search(r"\{\{DatumZelle\|(\d{4})-(\d{2})-(\d{2})", text)
    if match:
        return "-".join(match.groups())
    plain = re.sub(r"[\[\]]", "", wiki_clean(text))
    match = re.search(r"\b(\d{1,2})\.\s*([A-Za-zäöüÄÖÜ]+)\s+(\d{4})\b", plain)
    if match and match.group(2).lower() in MONTHS:
        return f"{match.group(3)}-{MONTHS[match.group(2).lower()]:02d}-{int(match.group(1)):02d}"
    match = re.search(r"\b(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})\b", plain)
    if match:
        day, month, year = match.groups()
        if len(year) == 2:
            year = ("20" if int(year) < 30 else "19") + year
        return f"{year}-{int(month):02d}-{int(day):02d}"
    return None


def wiki_position(text: str) -> str | None:
    plain = wiki_plain(text)
    match = re.search(r"\b(TW|LA|RL|RM|RR|RA|KM|KL)\b", plain)
    if match:
        return WIKI_POSITIONS[match.group(1)]
    for pattern, position in WIKI_POSITION_WORDS:
        if re.search(pattern, plain, re.IGNORECASE):
            return position
    return None


def wiki_squad(text: str) -> list[dict]:
    """Players of the 2026-27 squad table of a club article."""
    heads = [(m.start(), m.end(), m.group(2)) for m in re.finditer(r"^(=+)\s*(.*?)\s*=+\s*$", text, re.M)]
    body = ""
    for index, (_, end, title) in enumerate(heads):
        stop = heads[index + 1][0] if index + 1 < len(heads) else len(text)
        if re.search(r"kader", title, re.I) and re.search(r"2026/27|aktuell", title, re.I) and "{|" in text[end:stop]:
            body = text[end:stop]
            break
    body = wiki_clean(body)
    body = body[body.find("{|"):]
    players = []
    for row in re.split(r"\n\s*\|-[^\n]*", body):
        person = re.search(r"\{\{PersonZelle\|([^|}]*)\|([^|}]*)((?:\|[^{}]*)?)\}\}", row)
        if person:
            first, last, options = (part.strip() for part in person.groups())
            name, split = f"{first} {last}".strip(), (first, last)
            suffix = re.search(r"\|\s*k\s*=\s*([^|]*)", options)
            target = re.match(r"\|\s*([^|=]+?)\s*(?:\||$)", options)
            article = target.group(1).strip() if target else name + (f" ({suffix.group(1).strip()})" if suffix else "")
            if re.search(r"\|\s*nl\s*=\s*1", options):
                article = None
        else:
            links = [(a.strip(), (b or a).strip()) for a, b in re.findall(r"\[\[([^\]|]+)(?:\|([^\]]*))?\]\]", row)]
            links = [link for link in links if not NOT_A_PLAYER.search(link[0])]
            cells = [wiki_plain(re.sub(r"^\s*(?:style|align|class)=[^|]*\|", "", cell))
                     for cell in re.split(r"\|\||\n\s*[|!]", row)]
            words = [cell for cell in cells if re.fullmatch(r"[^\d,.()/]{2,}(?: [^\d,.()/]{2,})+", cell)]
            if not words:
                continue
            name, split = words[0], None
            article = next((target for target, label in links if fold(label) == fold(name)), None)
        born = wiki_date(row)
        if not born:
            continue
        number = re.search(r"(?:^|[|!\'\s}])(\d{1,2})\s*(?:\'\'\'\s*)?(?:\|\||\n)", re.sub(r"\{\{0(\|0)?\}\}", "", row))
        height = re.search(r"\b([12]),(\d{2})\b", row)
        weight = re.search(r"\b(\d{2,3})\s*kg\b", re.sub(r"\{\{0(\|0)?\}\}", "", row))
        flag = re.search(r"\{\{([A-Z]{3})\|#", row)
        position = None
        for cell in re.split(r"\|\||\n\s*[|!]", row):
            if fold(name) not in fold(wiki_plain(cell)):
                position = position or wiki_position(cell)
        players.append({
            "name": name, "split": split, "article": article, "born": born, "pos": position,
            "num": int(number.group(1)) if number else None,
            "height": int(height.group(1)) * 100 + int(height.group(2)) if height else None,
            "weight": int(weight.group(1)) if weight else None, "nat": ioc(flag.group(1)) if flag else None,
            "captain": "{{Kapitän" in row,
        })
    return players


# --------------------------------------------------------------------------------------------
# Official site
# --------------------------------------------------------------------------------------------

@functools.lru_cache(maxsize=None)
def clubs_in(season: tuple[str, str]) -> dict[str, dict]:
    """Club id on the official site -> club record."""
    answer = api("season/teams-in-season", seasonId=SEASONS[season])
    return {club["entityId"]: club for club in answer["includes"]["resources"]["entities"].values()}


def season_statistics(season: tuple[str, str], club: str) -> dict:
    return api("team/season-person-statistics", seasonId=SEASONS[season], teamId=club)


def official_squad(club: str) -> list[tuple[dict, dict]]:
    """(roster entry, person) of every named player of the current official squad."""
    answer = api("team/season-roster", seasonId=SEASONS[CURRENT], teamId=CLUBS[club][0])
    persons = answer["includes"]["resources"]["persons"]
    pairs = [(entry, persons[entry["person"]["id"]]) for entry in answer["data"]]
    return [(entry, person) for entry, person in pairs if person.get("nameFullLocal")]


def player_matches(season: tuple[str, str], person: str) -> list[dict]:
    """Statistics of one player, match by match, without the matches in progress."""
    rows = api("player/statistics-season-matches", playerId=person, seasonId=SEASONS[season])["data"]
    return [row for row in rows if row["fixtureId"] in finished_matches()] if season == CURRENT else rows


@functools.lru_cache(maxsize=None)
def finished_matches() -> set[str]:
    fixtures = api("season/fixtures", seasonId=SEASONS[CURRENT])["data"]
    return {fixture["fixtureId"] for fixture in fixtures if fixture["status"] == "CONFIRMED"}


@functools.lru_cache(maxsize=None)
def rated_players(season: tuple[str, str]) -> dict[str, dict[str, dict]]:
    """Person id -> {club id: season statistics} for everybody who has a performance index."""
    result: dict[str, dict[str, dict]] = {}
    for club in clubs_in(season):
        for row in season_statistics(season, club)["data"]:
            if (row["statistics"].get("handballPerformanceIndex") or 0) > 0:
                result.setdefault(row["person"]["id"].split(":")[1], {})[club] = row["statistics"]
    return result


def download_hbl() -> None:
    for name, competition in COMPETITIONS.items():
        api("seasons", competitionId=competition)
    for season, season_id in SEASONS.items():
        clubs = clubs_in(season)
        api("standings", seasonId=season_id)
        if season == CURRENT:
            api("season/fixtures", seasonId=season_id)
        print(season, len(clubs), "clubs", flush=True)
        for club, record in clubs.items():
            season_statistics(season, club)
            if season == CURRENT:
                api("team/season-roster", seasonId=season_id, teamId=club)
                api("team/season-roles", seasonId=season_id, teamId=club)
                info = api("team/info", teamId=club)["data"][0]
                venues = [info.get("defaultVenueId"), *(info.get("alternateVenueIds") or [])]
                for venue in filter(None, venues):
                    api("venue", venueId=venue)
            print("  ", record["nameFullLocal"], flush=True)
    squad = {entry["personId"] for club in CLUBS for entry, _ in official_squad(club)}
    for season in SEASONS:
        persons = sorted(squad & rated_players(season).keys())
        for number, person in enumerate(persons, start=1):
            player_matches(season, person)
            if number % 50 == 0 or number == len(persons):
                print(f"{season} match by match {number}/{len(persons)}", flush=True)


# --------------------------------------------------------------------------------------------
# Link between the official squads and Wikipedia
# --------------------------------------------------------------------------------------------

def name_tokens(name: str) -> set[str]:
    return {token for token in re.split(r"[^a-z0-9]+", fold(name)) if len(token) > 1}


def squad_row(person: dict, number: str | None, rows: list[dict]) -> dict | None:
    """Row of the Wikipedia squad table that describes this official player."""
    name = person.get("nameFullLocal") or ""
    best, best_score = None, 0
    for row in rows:
        common = len(name_tokens(name) & name_tokens(row["name"]))
        born = row["born"] == person.get("dob")
        if not common and born:  # other transliteration, such as Valiullin and Waliullin
            common = difflib.SequenceMatcher(None, fold(name), fold(row["name"])).ratio() > 0.75
        score = 2 * common + 3 * born + (str(row["num"]) == str(number))
        if common and score > best_score:
            best, best_score = row, score
    return best if best_score >= 4 else None


@functools.lru_cache(maxsize=None)
def squad_tables() -> dict[str, list[dict]]:
    articles = wiki_pages([article for _, article in CLUBS.values()])
    return {club: [row for row in wiki_squad(articles[article]["text"]) if row["pos"]]
            for club, (_, article) in CLUBS.items()}


def candidate_titles(person: dict, row: dict | None) -> list[str]:
    """Titles under which the article of a player may exist, best guess first."""
    names = [person["nameFullLocal"]]
    if row:
        names.insert(0, row["name"])
    given, family = person.get("nameGivenLocal") or "", person.get("nameFamilyLocal") or ""
    if len(given.split()) > 1:
        names.append(f"{given.split()[0]} {family}")
    titles = [row["article"]] if row and row["article"] else []
    for name in names:
        name = re.sub(r"\s+", " ", name).strip()
        titles += [name, f"{name} (Handballspieler)"]
    return list(dict.fromkeys(titles))


def infobox(text: str) -> dict[str, str]:
    """Parameters of the first "Infobox Handballer" of an article."""
    start = text.find("{{Infobox Handballer")
    if start < 0:
        start = text.find("{{Infobox Handballspieler")
    if start < 0:
        return {}
    depth, index = 0, start
    while index < len(text):
        if text.startswith("{{", index):
            depth, index = depth + 1, index + 2
        elif text.startswith("}}", index):
            depth, index = depth - 1, index + 2
            if depth == 0:
                break
        else:
            index += 1
    body = wiki_clean(text[start + 2:index - 2])
    fields, depth, current = {}, 0, ""
    for piece in re.split(r"(\{\{|\}\}|\[\[|\]\]|\|)", body):
        if piece in ("{{", "[["):
            depth += 1
        elif piece in ("}}", "]]"):
            depth -= 1
        if piece == "|" and depth == 0:
            key, _, value = current.partition("=")
            fields[key.strip().lower()] = value.strip()
            current = ""
        else:
            current += piece
    key, _, value = current.partition("=")
    fields[key.strip().lower()] = value.strip()
    return fields


def article_birth(article: dict) -> str | None:
    text = wiki_clean(article["text"] or "")
    born = wiki_date(infobox(text).get("geburtstag", ""))
    opening = re.search(r"(?:\(\*|geboren am|geb\. am).{0,120}", text[:6000], re.S)
    return born or (wiki_date(opening.group(0)) if opening else None)


def is_article_of(article: dict | None, person: dict) -> bool:
    if not article or not article["text"] or not re.search(r"handball", article["text"], re.I):
        return False
    lemma = re.sub(r"\s*\(.*\)$", "", article["title"])
    common = name_tokens(lemma) & name_tokens(person["nameFullLocal"])
    born = article_birth(article)
    if born == person.get("dob"):
        short = infobox(article["text"]).get("kurzname") or lemma
        return bool(common) or difflib.SequenceMatcher(None, fold(short), fold(person["nameFullLocal"])).ratio() > 0.75
    # a different birth date is accepted only when the article is about a player with the same full name
    # who plays for one of the 18 clubs (typing errors exist on both sides)
    club = wiki_plain(infobox(article["text"]).get("jetztverein", ""))
    return len(common) >= 2 and any(name_tokens(club) & name_tokens(name) for _, name in CLUBS.values())


def link_articles() -> dict[str, dict]:
    """Official person id -> Wikipedia article."""
    tables = squad_tables()
    waiting = {}
    for club in CLUBS:
        for entry, person in official_squad(club):
            waiting[entry["personId"]] = (person, candidate_titles(person, squad_row(person, entry["bib"], tables[club])))
    linked = {}
    while any(titles for _, titles in waiting.values()):
        articles = wiki_pages([titles[0] for _, titles in waiting.values() if titles])
        for person_id, (person, titles) in list(waiting.items()):
            if titles and is_article_of(articles.get(titles[0]), person):
                linked[person_id] = articles[titles[0]]
                del waiting[person_id]
            elif titles:
                del titles[0]
    return linked


def download_wiki() -> None:
    linked = link_articles()
    total = sum(len(official_squad(club)) for club in CLUBS)
    print(f"Wikipedia: {len(linked)} articles for {total} players", flush=True)


# --------------------------------------------------------------------------------------------
# Build data/raw/hbl.json
# --------------------------------------------------------------------------------------------

# id -> name, name for the scoreboard, code, city, colours. The colours are those of the real kits and
# of the club (infobox of the club article), dominant first.
TEAMS = {
    "magdeburg": ("SC Magdeburg", "SC Magdeburg", "SCM", "Magdeburg", ["#088a08", "#ffffff", "#e2001a"]),
    "fuchse-berlin": ("Füchse Berlin", "Füchse Berlin", "BER", "Berlin", ["#75ca9a", "#ffffff", "#a83346"]),
    "flensburg": ("SG Flensburg-Handewitt", "Flensburg", "SGF", "Flensburg", ["#000044", "#ffffff", "#e2001a"]),
    "gummersbach": ("VfL Gummersbach", "Gummersbach", "GUM", "Gummersbach", ["#174ea0", "#ffffff"]),
    "lemgo": ("TBV Lemgo Lippe", "TBV Lemgo", "TBV", "Lemgo", ["#2e2efe", "#ffffff", "#ff0000"]),
    "kiel": ("THW Kiel", "THW Kiel", "THW", "Kiel", ["#ffffff", "#000000"]),
    "melsungen": ("MT Melsungen", "MT Melsungen", "MTM", "Melsungen", ["#ff0000", "#ffffff"]),
    "rhein-neckar-lowen": ("Rhein-Neckar Löwen", "RN Löwen", "RNL", "Mannheim", ["#ffff00", "#000080", "#0000cd"]),
    "goppingen": ("Frisch Auf Göppingen", "Göppingen", "GOE", "Göppingen", ["#018881", "#ffffff"]),
    "hamburg": ("Handball Club Hamburg", "HC Hamburg", "HCH", "Hamburg", ["#c41c27", "#ffffff", "#0000ff"]),
    "hannover-burgdorf": ("TSV Hannover-Burgdorf", "Hannover", "HAN", "Hannover", ["#138f2c", "#ffffff", "#000000"]),
    "stuttgart": ("TVB Stuttgart", "TVB Stuttgart", "TVB", "Stuttgart", ["#0000ff", "#ffffff", "#000000"]),
    "bergischer-hc": ("Bergischer HC", "Bergischer HC", "BHC", "Wuppertal", ["#224488", "#ffffff"]),
    "eisenach": ("ThSV Eisenach", "ThSV Eisenach", "EIS", "Eisenach", ["#0040ff", "#ffffff"]),
    "erlangen": ("HC Erlangen", "HC Erlangen", "HCE", "Erlangen", ["#000000", "#ff0000", "#0000ff"]),
    "wetzlar": ("HSG Wetzlar", "HSG Wetzlar", "WET", "Wetzlar", ["#14544b", "#ffffff"]),
    "balingen-weilstetten": ("HBW Balingen-Weilstetten", "HBW Balingen", "HBW", "Balingen", ["#0040ff", "#ff0000"]),
    "bietigheim": ("SG BBM Bietigheim", "SG Bietigheim", "SGB", "Bietigheim-Bissingen",
                   ["#000099", "#ee131e", "#ffffff"]),
}
ARENA_NAMES = {  # official spelling in capitals -> normal spelling
    "MEY GENERALBAU ARENA": "Mey Generalbau Arena",
    "PHOENIX CONTACT arena": "Phoenix Contact Arena",
    "MERKUR OSTSEEHALLE": "Merkur Ostseehalle",
    "PSD Bank Nürnberg ARENA": "PSD Bank Nürnberg Arena",
}
# Main hand of a player described as "beidhändig" (both hands) by Wikipedia. Source: his interview on
# ehfcl.eurohandball.com, 11 August 2020, "I feel almost as good with my left as I do with my right now".
MAIN_HAND = {"Elias Ellefsen á Skipagøtu": "R"}
MAX_SQUAD, MIN_SQUAD, MAX_KEEPERS = 20, 16, 3

IOC_CODES = set("""FRA GER DEN ESP SWE NOR ISL POR CRO SLO SRB BIH MNE MKD HUN POL CZE SVK AUT SUI NED BEL ITA ROU
BLR RUS UKR LTU LAT EST FIN FRO GRE TUR ISR EGY TUN ALG MAR ANG CPV GUI CGO CMR CIV SEN NGR BRA ARG CHI URU PAR CUB
MEX USA CAN JPN KOR CHN QAT BRN KSA KUW IRI UAE AUS NZL KOS GEO MDA LUX GBR IRL COD GAB BUL CYP ALB""".split())
ISO_TO_IOC = {
    "DEU": "GER", "DNK": "DEN", "HRV": "CRO", "SVN": "SLO", "CHE": "SUI", "NLD": "NED", "PRT": "POR", "DZA": "ALG",
    "LVA": "LAT", "GRC": "GRE", "IRN": "IRI", "SAU": "KSA", "KWT": "KUW", "BHR": "BRN", "ARE": "UAE", "CHL": "CHI",
    "URY": "URU", "PRY": "PAR", "AGO": "ANG", "GIN": "GUI", "COG": "CGO", "XKX": "KOS", "BGR": "BUL",
}
OFFICIAL_POSITIONS = {"G": "GK", "P": "PV", "LW": "LW", "LB": "LB", "CB": "CB", "RB": "RB", "RW": "RW"}

# Zones of the official statistics. Their sum plus the 7 m throws gives the total; a break-through is
# counted a second time in the zone of the throw.
ZONES = {"wing": "wing", "six": "sixMetre", "nine": "nineMetre", "pivot": "pivot", "fastBreak": "fastBreak",
         "far": "backCourt", "breakThrough": "breakThrough"}

NOT_SENIOR = re.compile(r"jugend|junior|U[- ]?\d\d|B-Auswahl|B-National|beach|Auswahl", re.IGNORECASE)


def ioc(code: str | None) -> str | None:
    code = ISO_TO_IOC.get(code, code)
    return code if code in IOC_CODES else None


def seconds(duration: str | None) -> float:
    """ISO 8601 duration such as PT58M23S."""
    match = re.fullmatch(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?", duration or "")
    if not match:
        return 0.0
    hours, minutes, rest = (float(part or 0) for part in match.groups())
    return hours * 3600 + minutes * 60 + rest


def number_or_none(value, low: int, high: int) -> int | None:
    """Plausible whole number; the official site writes 0 for "unknown"."""
    try:
        value = round(float(value))
    except (TypeError, ValueError):
        return None
    return value if low <= value <= high else None


def majority(official, *others):
    """Value given by at least two sources, otherwise the official one, otherwise the first known one."""
    known = [value for value in (official, *others) if value is not None]
    for value in known:
        if known.count(value) >= 2:
            return value
    return known[0] if known else None


def player_name(person: dict, row: dict | None, article: dict | None) -> tuple[str, str]:
    """Usual first and last names: the official ones with the accents of Wikipedia, without middle names."""
    given = (person.get("nameGivenLocal") or "").split()
    family = (person.get("nameFamilyLocal") or "").split()
    known = [row["name"]] if row else []
    if article:
        known += [re.sub(r"\s*\(.*\)$", "", article["title"]), wiki_plain(infobox(article["text"]).get("kurzname", ""))]
    known = [name.replace("’", "'") for name in known if name]
    official = {fold(token) for token in given + family}
    for name in known:
        tokens = name.split()
        if len(tokens) >= 2 and all(fold(token) in official for token in tokens):
            # Wikipedia uses a part of the official names: "Lars Mitchell Kooij" is known as Lars Kooij
            surname = {fold(token) for token in family}
            start = next((i for i, token in enumerate(tokens) if i and fold(token) in surname), len(tokens) - 1)
            return " ".join(tokens[:start]), " ".join(tokens[start:])
    spelling = {fold(token): token for name in reversed(known) for token in name.split()}
    if fold("-".join(given)) in spelling:
        given = [spelling[fold("-".join(given))]]
    elif spelling:
        given = [token for token in given if fold(token) in spelling] or given
    return (" ".join(spelling.get(fold(token), token) for token in given),
            " ".join(spelling.get(fold(token), token) for token in family))


def player_hand(article: dict | None) -> str | None:
    if not article:
        return None
    text = infobox(article["text"]).get("wurfhand", "").lower()
    left, right = "links" in text, "rechts" in text
    if "beid" in text:
        return MAIN_HAND.get(article["title"])
    if not left and not right:
        left, right = "Linkshänder" in article["text"], "Rechtshänder" in article["text"]
    return None if left == right else "L" if left else "R"


POSITION_GROUPS = {"GK": "keeper", "LW": "wing", "RW": "wing", "PV": "pivot", "LB": "back", "CB": "back", "RB": "back"}


def shooting_group(person: str) -> str | None:
    """Where a player really throws from: "wing", "pivot" or "back" (last season with at least 5 throws)."""
    for season in SEASONS:
        clubs = rated_players(season).get(person, {}).values()
        throws = {group: sum(figures.get(key) or 0 for figures in clubs for key in keys) for group, keys in
                  (("wing", ["wingShots"]), ("pivot", ["pivotShots"]), ("back", ["sixMetreShots", "nineMetreShots"]))}
        if sum(throws.values()) >= 5:
            return max(throws, key=throws.get)
    return None


def box_positions(box: dict[str, str]) -> list[str]:
    codes = re.findall(r"\b(TW|LA|RL|RM|RR|RA|KM|KL)\b", wiki_plain(box.get("position", "") + " " + box.get("zweitposition", "")))
    return list(dict.fromkeys(WIKI_POSITIONS[code] for code in codes))


def senior_teams(box: dict[str, str]) -> list[tuple[str | None, int | None, int | None]]:
    """(country, matches, goals) for every senior national team of an infobox."""
    split = lambda text: [part for part in re.split(r"<br\s*/?>", text) if part.strip()]
    teams, counts = split(box.get("nationalmannschaft", "")), split(box.get("länderspiele (tore)", ""))
    if len(teams) != len(counts):
        return []
    result = []
    for team, count in zip(teams, counts):
        if NOT_SENIOR.search(team):
            continue
        flag = re.search(r"\{\{([A-Z]{3})\b", team)
        numbers = re.search(r"(\d+)[^\d(]*(?:\([^\d)]*(\d+))?", wiki_plain(count))
        if numbers:
            goals = numbers.group(2)
            result.append((ioc(flag.group(1)) if flag else None, int(numbers.group(1)), int(goals) if goals else None))
    return result


@functools.lru_cache(maxsize=None)
def is_recorded(season: tuple[str, str], key: str) -> bool:
    """False for a statistic that the site did not collect at all in that season."""
    return any(figures.get(key) for clubs in rated_players(season).values() for figures in clubs.values())


ACTIONS = ["goalsScored", "shots", "assists", "technicalFaults", "steals", "blocks", "twoMinuteSuspensions", "stopFouls",
           "goalKeeperShotsAgainst", "sevenMetrePenaltiesAwarded", "sevenMetrePenaltiesCaused", "yellowCards", "redCards"]


def took_part(match: dict) -> bool:
    """The site also lists the matches spent on the bench: look for an index, court time or any action."""
    return (match.get("handballPerformanceIndex") or 0) > 0 or seconds(match.get("timeOnPlayingField")) > 0 or \
        any((match.get(key) or 0) > 0 for key in ACTIONS)


def median(values: list[float], digits: int = 1, least: int = 1) -> float | None:
    return round(statistics.median(values), digits) if len(values) >= least else None


def season_entry(season: tuple[str, str], person: str, keeper: bool) -> dict | None:
    """Totals of one season; the two clubs of a player who moved during the season are added up."""
    clubs = rated_players(season).get(person)
    if not clubs:
        return None

    def total(key: str) -> int:
        return round(sum(figures.get(key) or 0 for figures in clubs.values()))

    matches = [match for match in (row["statistics"] for row in player_matches(season, person)) if took_part(match)]
    # The index of a match is 0 or empty for a player who stayed on the bench, and it was not computed in
    # one match in six of 2025-26 (50 of 306): average of the matches that have one.
    index = [match["handballPerformanceIndex"] for match in matches if (match.get("handballPerformanceIndex") or 0) > 0]
    # Tracking data. Sensors failed in some matches of 2025-26 (missing minutes, 50 km/h sprints), so medians
    # are used: they agree between the two seasons (correlation 0.87 for the speed, 0.96 for the distance).
    court = [seconds(match.get("timeOnPlayingField")) / 60 for match in matches]
    long = [(minutes, match) for minutes, match in zip(court, matches) if minutes >= 10]
    speeds = [match["speedMax"] * 3.6 for _, match in long if match.get("speedMax")]
    paces = [match["distanceTotal"] / minutes for minutes, match in long if match.get("distanceTotal")]
    saved, conceded = total("goalKeeperShotsSaved"), total("goalKeeperGoalsAgainst")

    detail: dict = {
        "ratedMatches": len(index), "trackedMatches": sum(minutes > 0 for minutes in court),
        "minutesPerMatch": median([minutes for minutes in court if minutes > 0]),
        "speed": median(speeds, least=3),  # km/h, usual top speed in a match
        "topSpeed": round(max(club.get("speedMax") or 0 for club in clubs.values()) * 3.6, 1) or None
        if season == CURRENT else None,  # km/h, best of the season
        "metresPerMinute": median(paces, 0, least=3),
    }
    if keeper:
        detail["conceded"] = conceded
        zones = {}
        for name, key in {**ZONES, "seven": "sevenMetre"}.items():
            prefix = "goalKeeper" + key[0].upper() + key[1:]
            stopped = total(prefix + "ShotsSaved")
            zones[name] = [stopped, stopped + total(prefix + "GoalsAgainst")]
        detail["savesByZone"] = zones  # [saves, shots on goal]
    else:
        detail["sevenWon"] = total("sevenMetrePenaltiesAwarded")
        detail["stops"] = total("stopFouls") if is_recorded(season, "stopFouls") else None
        detail["goalsByZone"] = {name: [total(key + "GoalsScored"), total(key + "Shots")] for name, key in ZONES.items()}

    return {
        "season": season[0], "comp": season[1], "matches": len(matches),
        "goals": total("goalsScored"), "shots": total("shots"),
        "sevenGoals": total("sevenMetreGoalsScored"), "sevenShots": total("sevenMetreShots"),
        "assists": total("assists"), "turnovers": total("technicalFaults"),
        "steals": total("steals"), "blocks": total("blocks"), "twoMin": total("twoMinuteSuspensions"),
        "saves": saved if keeper else None,
        "savePct": round(100 * saved / (saved + conceded), 1) if keeper and saved + conceded else None,
        "savesOn7m": total("goalKeeperSevenMetreShotsSaved") if keeper else None,
        "index": round(sum(index) / len(index), 1) if index else None, "indexName": "HPI",
        "detail": detail,
    }


def candidate(club: str, entry: dict, person: dict, row: dict | None, article: dict | None) -> dict:
    """Merge the three descriptions of a player: official roster, club article and player article."""
    box = infobox(article["text"]) if article else {}
    extra = person.get("additionalDetails") or {}
    first, last = player_name(person, row, article)
    label = f"{club}: {first} {last}"

    official = OFFICIAL_POSITIONS.get(entry["position"])
    listed, detailed = row["pos"] if row else None, box_positions(box)
    options = [official, listed, detailed[0] if detailed else None]
    position = majority(*options)
    if len({POSITION_GROUPS[option] for option in options if option}) > 1:
        # for example a pivot for one source and a back for another: the throws decide
        group = shooting_group(entry["personId"])
        fitting = [option for option in options if option and POSITION_GROUPS[option] == group]
        position = majority(*fitting) if fitting else position
    others = [other for other in dict.fromkeys([official, listed, *detailed])
              if other and other != position and "GK" not in (other, position)]

    births = [person.get("dob"), row["born"] if row else None, article_birth(article) if article else None]
    # on Wikipedia a first of January that contradicts the official date means "day unknown"
    births[1:] = [None if birth and birth != births[0] and birth.endswith("-01-01") else birth for birth in births[1:]]
    born = majority(*births)
    if len({birth for birth in births if birth}) > 1:
        doubt(f"{label}: birth date {births[0]} (official), {births[1]} (club article), {births[2]} (player article), kept {born}")

    heights = [number_or_none(extra.get("height"), 160, 225), row["height"] if row else None]
    size = re.search(r"([12])[,.](\d{2})", box.get("länge", ""))
    heights.append(int(size.group(1)) * 100 + int(size.group(2)) if size else None)
    known = sorted(height for height in heights if height)
    height = heights[0] or (known[0] if known else None)
    if known and known[-1] - known[0] >= 4:
        height = known[len(known) // 2] if len(known) == 3 else height
        doubt(f"{label}: height {heights[0]} (official), {heights[1]} (club article), {heights[2]} (player article), kept {height}")
    weight = number_or_none(extra.get("weight"), 60, 150) or (row["weight"] if row else None)

    teams = senior_teams(box)
    passport = ioc(person.get("nationality"))
    flag = re.search(r"\{\{([A-Z]{3})\b", box.get("nationalität", ""))
    flag = ioc(flag.group(1)) if flag else None
    countries = [team[0] for team in teams if team[0]]
    nation = passport if passport in countries or not countries else countries[-1]
    nation = nation or flag or (row["nat"] if row else None)
    if passport and nation != passport or flag and passport and flag != passport and not countries:
        doubt(f"{label}: nationality {passport} (official), {flag} and national team {countries} (player article), kept {nation}")
    team = next((team for team in reversed(teams) if team[0] == nation), None)

    keeper = position == "GK"
    stats = [season_entry(season, entry["personId"], keeper) for season in SEASONS]
    player = {
        "first": first, "last": last,
        "num": number_or_none(entry["bib"], 1, 99) or (row["num"] if row else None),
        "nat": nation, "pos": position, "pos2": others, "hand": player_hand(article), "born": born,
        "height": height, "weight": weight,
        "caps": team[1] if team else None, "natGoals": team[2] if team else None,
        "stats": [season for season in stats if season],
    }
    if "beid" in box.get("wurfhand", "").lower():
        player["bothHands"] = True
    if row and row["captain"]:
        player["captain"] = True
    return player


DOUBTS: list[str] = []


def doubt(text: str) -> None:
    DOUBTS.append(text)


def court_minutes(player: dict, season: str) -> float:
    """Approximate playing time of a season; without tracking (2. HBL), 25 minutes per match."""
    entries = [entry for entry in player["stats"] if entry["season"] == season]
    return sum(entry["matches"] * (entry["detail"]["minutesPerMatch"] or 25) for entry in entries)


def importance(player: dict) -> float:
    return court_minutes(player, "2026-27") + 0.4 * court_minutes(player, "2025-26")


def choose_squad(first_team: list[dict], others: list[dict]) -> list[dict]:
    """First-team squad of the club, completed by the most used youth players, 16 to 20 players."""
    regular = [player for player in others if any(e["season"] == "2026-27" and e["matches"] >= 5 for e in player["stats"])]
    squad = first_team + regular
    spare = sorted((player for player in others if player not in regular), key=importance, reverse=True)
    while spare and (len(squad) < MIN_SQUAD or sum(player["pos"] == "GK" for player in squad) < 2 and
                     any(player["pos"] == "GK" for player in spare)):
        wanted = [player for player in spare if player["pos"] == "GK"] if sum(p["pos"] == "GK" for p in squad) < 2 else []
        player = (wanted or spare)[0]
        spare.remove(player)
        squad.append(player)
    keepers = sorted((player for player in squad if player["pos"] == "GK"), key=importance, reverse=True)
    for player in keepers[MAX_KEEPERS:]:
        squad.remove(player)
    while len(squad) > MAX_SQUAD:
        # the least used player whose position stays covered by two others
        removable = [player for player in squad if sum(other["pos"] == player["pos"] for other in squad) > 2]
        squad.remove(min(removable, key=importance))
    order = ["GK", "LW", "LB", "CB", "RB", "RW", "PV"]
    return sorted(squad, key=lambda player: (order.index(player["pos"]), -importance(player)))


def unique_numbers(squad: list[dict], label: str) -> None:
    """Two registered players may share a number (they never play together): the most used one keeps it."""
    taken = set()
    for player in sorted(squad, key=importance, reverse=True):
        if player["num"] in taken:
            doubt(f"{label}: number {player['num']} is given to several players, removed for {player['last']}")
            player["num"] = None
        elif player["num"] is not None:
            taken.add(player["num"])


def club_coach(club: str, article: dict) -> str | None:
    answer = api("team/season-roles", seasonId=SEASONS[CURRENT], teamId=CLUBS[club][0])
    persons = answer["includes"]["resources"]["persons"]
    known = {fold(token): token for name in re.findall(r"\[\[([^\]|]+)", article["text"]) for token in name.split()}
    names = [persons[role["person"]["id"]]["nameFullLocal"] for role in answer["data"]
             if role["role"] == "COACH" and role["status"] == "ACTIVE"]
    return " & ".join(" ".join(known.get(fold(token), token) for token in name.split()) for name in names) or None


def club_arena(club: str) -> dict | None:
    """Hall with the most home matches of the season."""
    fixtures = api("season/fixtures", seasonId=SEASONS[CURRENT])["data"]
    halls = collections.Counter()
    for fixture in fixtures:
        home = next((side for side in fixture["competitors"] if side["isHome"]), None)
        if home and home["entityId"] == CLUBS[club][0] and fixture.get("venueId"):
            halls[fixture["venueId"]] += 1
    if not halls:
        return None
    hall = api("venue", venueId=halls.most_common(1)[0][0])["data"][0]
    name = " ".join(hall["nameLocal"].split())
    return {"name": ARENA_NAMES.get(name, name), "city": ((hall.get("address") or {}).get("city") or "").strip() or None,
            "capacity": number_or_none(hall.get("capacity"), 300, 30000)}


def club_kits(article: dict) -> dict | None:
    """Colours of the home and away kits in the first infobox of the club article."""
    def colour(key: str) -> str | None:
        match = re.search(rf"\|\s*{key}\s*=\s*([0-9A-Fa-f]{{6}}|[0-9A-Fa-f]{{3}})\s*(?:\n|\|)", article["text"])
        if not match:
            return None
        value = match.group(1).lower()
        return "#" + (value if len(value) == 6 else "".join(2 * digit for digit in value))

    kits = {name: {"shirt": colour(f"body{n}"), "sleeves": colour(f"leftarm{n}"), "shorts": colour(f"shorts{n}")}
            for n, name in ((1, "home"), (2, "away"))}
    return kits if kits["home"]["shirt"] else None


def positions_in_table(season: tuple[str, str]) -> dict[str, dict]:
    rows = [row for row in api("standings", seasonId=SEASONS[season])["data"] if row.get("roundNumber") is None]
    return {row["entityId"]: row for row in rows}


def build() -> None:
    tables, linked = squad_tables(), link_articles()
    articles = wiki_pages([article for _, article in CLUBS.values()])
    before, before2, now = (positions_in_table(season) for season in (("2025-26", "hbl"), ("2025-26", "hbl2"), CURRENT))
    teams, doubts = [], []
    for club, (official_id, title) in CLUBS.items():
        name, short, abbr, city, colors = TEAMS[club]
        first_team, others = [], []
        for entry, person in official_squad(club):
            if entry["position"] not in OFFICIAL_POSITIONS:
                continue
            row = squad_row(person, entry["bib"], tables[club])
            (first_team if row else others).append(candidate(club, entry, person, row, linked.get(entry["personId"])))
        squad = choose_squad(first_team, others)
        unique_numbers(squad, club)
        kept = tuple(f"{club}: {player['first']} {player['last']}:" for player in squad)
        doubts += [text for text in DOUBTS if text.startswith((*kept, f"{club}: number"))]
        if official_id in before:
            last = {"rank": before[official_id]["position"]}
        else:  # promoted: no rank in the first division
            last = {"rank": None, "comp": "hbl2", "rankInComp": before2[official_id]["position"]}
        table = now[official_id]
        teams.append({
            "id": club, "name": name, "short": short, "abbr": abbr, "kind": "club", "country": "GER", "city": city,
            "coach": club_coach(club, articles[title]), "arena": club_arena(club), "colors": colors,
            "kits": club_kits(articles[title]), "lastSeason": last,
            "thisSeason": {"rank": table["position"], "played": table["calculated"]["OVERALL"]["played"],
                           "points": table["points"]["OVERALL"]["standingPoints"]},
            "players": squad,
        })
    document = {
        "source": "hbl", "fetchedAt": FETCHED_AT,
        "urls": ["https://www.opel-hbl.de/en/hbl/teams", "https://www.opel-hbl.de/en/handball-perfomance-index",
                 "https://de.wikipedia.org/wiki/Handball-Bundesliga_2026/27",
                 *(f"https://de.wikipedia.org/wiki/{urllib.parse.quote(title.replace(' ', '_'))}" for _, title in CLUBS.values())],
        "teams": teams,
    }
    check(document)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(document, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    for line in doubts:
        print("  doubtful:", line)
    print(f"{OUT.relative_to(ROOT)}: {len(teams)} teams, {sum(len(team['players']) for team in teams)} players")


def check(document: dict) -> None:
    """Stop before writing anything that breaks the contract of docs/DATA.md."""
    problems = []
    for key in ("id", "abbr", "short"):
        values = [team[key] for team in document["teams"]]
        if len(set(values)) != len(values):
            problems.append(f"{key} is not unique")
    for team in document["teams"]:
        squad = team["players"]
        if len(team["short"]) > 14 or not re.fullmatch(r"[A-Z]{3}", team["abbr"]):
            problems.append(f"{team['id']}: short name or code")
        if not MIN_SQUAD <= len(squad) <= MAX_SQUAD or sum(player["pos"] == "GK" for player in squad) < 2:
            problems.append(f"{team['id']}: squad of {len(squad)}")
        missing = {"GK", "LW", "LB", "CB", "RB", "RW", "PV"} - {player["pos"] for player in squad}
        if missing:
            problems.append(f"{team['id']}: nobody at {sorted(missing)}")
        numbers = [player["num"] for player in squad if player["num"] is not None]
        if len(set(numbers)) != len(numbers):
            problems.append(f"{team['id']}: shirt number used twice")
        for player in squad:
            label = f"{team['id']}: {player['first']} {player['last']}"
            if not player["first"] or not player["last"] or player["last"].isupper():
                problems.append(f"{label}: name")
            if player["nat"] is not None and player["nat"] not in IOC_CODES:
                problems.append(f"{label}: country {player['nat']}")
            if player["born"] and not "1980-01-01" <= player["born"] <= "2010-12-31":
                problems.append(f"{label}: birth date {player['born']}")
            for entry in player["stats"]:
                if entry["goals"] > entry["shots"] or entry["sevenGoals"] > entry["sevenShots"] or \
                        entry["index"] is not None and not 0 < entry["index"] <= 100:
                    problems.append(f"{label}: statistics {entry['season']} {entry['comp']}")
    if problems:
        raise SystemExit("\n".join(problems))


def main() -> None:
    global OFFLINE
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--stage", choices=["all", "hbl", "wiki", "build"], default="all")
    parser.add_argument("--offline", action="store_true", help="use the cache only")
    options = parser.parse_args()
    OFFLINE = options.offline
    if options.stage in ("all", "hbl"):
        download_hbl()
    if options.stage in ("all", "wiki"):
        download_wiki()
    if options.stage in ("all", "build"):
        build()


if __name__ == "__main__":
    main()
