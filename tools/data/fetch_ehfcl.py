#!/usr/bin/env python3
"""Source "ehfcl": the 24 clubs of the men's EHF Champions League 2026-27.

Writes data/raw/ehfcl.json (schema: docs/DATA.md, section 2).

    python3 -I tools/data/fetch_ehfcl.py                 # everything, cache first
    python3 -I tools/data/fetch_ehfcl.py --stage ehf     # only download ehfcl.eurohandball.com
    python3 -I tools/data/fetch_ehfcl.py --stage wiki    # only download Wikipedia
    python3 -I tools/data/fetch_ehfcl.py --stage build   # only build the JSON file
    python3 -I tools/data/fetch_ehfcl.py --offline       # never touch the network
    python3 -I tools/data/fetch_ehfcl.py --report        # also print every squad, to review it

Every answer is cached under $HANDBALL_CACHE/ehfcl/, so a second run needs no network.

Sources
  ehfcl.eurohandball.com   official site, through its public JSON services: registered players, shirt
                           numbers, positions, birth dates, heights, weights, nationality, statistics of
                           each player for a season, halls, groups
  *.wikipedia.org          common spelling of the names, throwing hand, other positions, national team
                           caps, coaches, arenas, colours of the clubs and of their kits, rank in the
                           last domestic season
An article is only used when it gives the same birth date as the official site.

What is not published stays null: nothing is guessed.
"""

from __future__ import annotations

import argparse
import functools
import hashlib
import html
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
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "raw" / "ehfcl.json"
CACHE = Path(os.environ.get("HANDBALL_CACHE", "/tmp/claude-0/s/692326871268/scratchpad/cache")) / "ehfcl"
USER_AGENT = "handball-game-research/1.0"
FETCHED_AT = "2026-12-22"

EHF = "https://ehfcl.eurohandball.com"
SEASONS = ("2026-27", "2025-26")
CURRENT = SEASONS[0]
LANGUAGES = ("de", "en", "fr")
MIN_PLAYERS, MAX_PLAYERS, MAX_KEEPERS = 16, 20, 3

# --------------------------------------------------------------------------------------------
# Clubs
#   ehf      club id on the official site
#   name     name used by the EHF in 2026-27
#   rank     final rank in the domestic league 2025-26 (en.wikipedia, "2026-27 EHF Champions League")
#   coach    head coach in December 2026: official site, checked with Wikipedia and the press
#   arena    hall of the home matches in the competition (official site), capacity from Wikipedia
#   colors   club colours, from the infobox or the navigation box of the Wikipedia articles
#   article  title of the English article
#   kits     article whose infobox states the colours of the kits, None when the articles only show a
#            picture of the shirt or contradict each other
# The clubs of the Bundesliga have the same code, colours and arena as in fetch_hbl.py.
# --------------------------------------------------------------------------------------------

CLUBS = {
    # group A
    "veszprem": {
        "ehf": "jV5CzKP5W_-TGMWEwA-jVQ", "name": "One Veszprém HC", "short": "Veszprém", "abbr": "VES",
        "country": "HUN", "city": "Veszprém", "rank": 1, "coach": "Xavier Pascual",
        "arena": ("One Veszprém Aréna", "Veszprém", 5096), "colors": ["#ee1212", "#ffffff", "#000000"],
        "article": "Veszprém KC", "kits": None},
    "fuchse-berlin": {
        "ehf": "djTz_stKMDorjkgRSoN_-A", "name": "Füchse Berlin", "short": "Füchse Berlin", "abbr": "BER",
        "country": "GER", "city": "Berlin", "rank": 2, "coach": "Nicolej Krickau",
        "arena": ("Max-Schmeling-Halle", "Berlin", 9000), "colors": ["#75ca9a", "#ffffff", "#a83346"],
        "article": "Füchse Berlin (handball)", "kits": ("de", "Füchse Berlin")},
    "porto": {
        "ehf": "uYb9EPpc0qKlB7v804qRWQ", "name": "FC Porto", "short": "FC Porto", "abbr": "FCP",
        "country": "POR", "city": "Porto", "rank": 2, "coach": "Carlos Martingo",
        "arena": ("Dragão Arena", "Porto", 2179), "colors": ["#0022ea", "#ffffff", "#000054"],
        "article": "FC Porto (handball)", "kits": ("fr", "FC Porto (handball)")},
    "partizan": {
        # Raúl González left on 9 November 2026, his assistant leads the team until the end of the season.
        "ehf": "C5EvJSxoeurZXu04WtORYg", "name": "RK Partizan AdmiralBet", "short": "Partizan", "abbr": "PTZ",
        "country": "SRB", "city": "Belgrade", "rank": 1, "coach": "Marko Pavlović",
        "arena": ("Hala Aleksandar Nikolić", "Belgrade", 8000), "colors": ["#000000", "#ffffff"],
        "article": "RK Partizan", "kits": ("en", "RK Partizan")},
    # group B
    "plock": {
        "ehf": "Qg5-SUEq-U2qV3euQZ48RQ", "name": "Orlen Wisła Płock", "short": "Wisła Płock", "abbr": "PLO",
        "country": "POL", "city": "Płock", "rank": 2, "coach": "Xavi Sabaté",
        "arena": ("Orlen Arena", "Płock", 5492), "colors": ["#2b65ec", "#ffffff", "#000044"],
        "article": "Wisła Płock (handball)", "kits": None},
    "melsungen": {
        "ehf": "uKoszRGjxt-bSoiTc0_G5A", "name": "MT Melsungen", "short": "MT Melsungen", "abbr": "MTM",
        "country": "GER", "city": "Melsungen", "rank": 7, "coach": "Roberto García Parrondo",
        "arena": ("Rothenbach-Halle", "Kassel", 4500), "colors": ["#ff0000", "#ffffff"],
        "article": "MT Melsungen", "kits": ("de", "MT Melsungen")},
    "nantes": {
        "ehf": "UlvtLsTlg8pJWiC7dxqtTg", "name": "HBC Nantes", "short": "Nantes", "abbr": "NAN",
        "country": "FRA", "city": "Nantes", "rank": 2, "coach": "Grégory Cojean",
        "arena": ("Palais des Sports de Beaulieu", "Nantes", 5902), "colors": ["#463271", "#ffd800", "#ffffff"],
        "article": "HBC Nantes", "kits": None},
    "vardar": {
        "ehf": "Ho3NNL6A9g9hqo66bLkuTg", "name": "HC Vardar 1961", "short": "Vardar", "abbr": "VAR",
        "country": "MKD", "city": "Skopje", "rank": 1, "coach": "Ivan Čupić",
        "arena": ("Jane Sandanski Arena", "Skopje", 6000), "colors": ["#ee1212", "#000000", "#ffffff"],
        "article": "RK Vardar", "kits": ("de", "RK Vardar Skopje")},
    # group C
    "psg": {
        "ehf": "hputODilVqNbBbAttPlUww", "name": "Paris Saint-Germain Handball", "short": "Paris SG", "abbr": "PSG",
        "country": "FRA", "city": "Paris", "rank": 1, "coach": "Stefan Madsen",
        "arena": ("Stade Pierre-de-Coubertin", "Paris", 4016), "colors": ["#003665", "#d32a31", "#ffffff"],
        "article": "Paris Saint-Germain Handball", "kits": None},
    "aalborg": {
        # Simon Dahl was dismissed at the end of November 2026; Arnór Atlason takes over on 1 January 2027.
        "ehf": "r3kx-fSDDsxclIR8-Kt8bA", "name": "Aalborg Håndbold", "short": "Aalborg", "abbr": "AAL",
        "country": "DEN", "city": "Aalborg", "rank": 1, "coach": "Henrik Kronborg",
        "arena": ("Sparekassen Danmark Arena", "Aalborg", 5500), "colors": ["#e41b13", "#ffffff"],
        "article": "Aalborg Håndbold", "kits": ("en", "Aalborg Håndbold")},
    "zagreb": {
        "ehf": "fPt471s6HJshvKo2LhvMJQ", "name": "RK Zagreb", "short": "RK Zagreb", "abbr": "ZAG",
        "country": "CRO", "city": "Zagreb", "rank": 1, "coach": "Hrvoje Horvat",
        "arena": ("Arena Zagreb", "Zagreb", 15200), "colors": ["#00658f", "#ffffff"],
        "article": "RK Zagreb", "kits": None},
    "celje": {
        "ehf": "uTYputEzhQwfzaP-rRzXPg", "name": "RK Celje Pivovarna Laško", "short": "RK Celje", "abbr": "CEL",
        "country": "SLO", "city": "Celje", "rank": 1, "coach": "Klemen Luzar",
        "arena": ("Dvorana Zlatorog", "Celje", 5191), "colors": ["#e8d51e", "#0a55c5", "#1a1d20"],
        "article": "RK Celje", "kits": ("en", "RK Celje")},
    # group D
    "sporting": {
        "ehf": "_q2ySU3AKuzidiJ8KmSvhw", "name": "Sporting CP", "short": "Sporting CP", "abbr": "SCP",
        "country": "POR", "city": "Lisbon", "rank": 1, "coach": "Ricardo Costa",
        "arena": ("Pavilhão João Rocha", "Lisbon", 3000), "colors": ["#008156", "#ffffff", "#000000"],
        "article": "Sporting CP (handball)", "kits": None},
    "gog": {
        "ehf": "dzpyHR4kw7L5oI3flWtPSQ", "name": "GOG Håndbold", "short": "GOG", "abbr": "GOG",
        "country": "DEN", "city": "Gudme", "rank": 3, "coach": "Kasper Christensen",
        "arena": ("Arena Svendborg", "Svendborg", 4500), "colors": ["#ffff00", "#ff0000", "#ffffff"],
        "article": "GOG Håndbold", "kits": ("en", "GOG Håndbold")},
    "szeged": {
        # Jonas Källman replaced Michael Apelgren on 27 November 2026.
        "ehf": "o6ldhiKKGS3pSYfUOHfy-Q", "name": "OTP Bank - Pick Szeged", "short": "Pick Szeged", "abbr": "SZE",
        "country": "HUN", "city": "Szeged", "rank": 2, "coach": "Jonas Källman",
        "arena": ("Pick Aréna", "Szeged", 8143), "colors": ["#15317e", "#ffffff", "#00bfff"],
        "article": "SC Pick Szeged", "kits": ("en", "SC Pick Szeged")},
    "kristianstad": {
        "ehf": "u9lazDtoBl4JBHql7Hn3IQ", "name": "IFK Kristianstad", "short": "Kristianstad", "abbr": "IFK",
        "country": "SWE", "city": "Kristianstad", "rank": 1, "coach": "Björn Sätherström",
        "arena": ("Kristianstad Arena", "Kristianstad", 4700), "colors": ["#ff6600", "#ffffff", "#000000"],
        "article": "IFK Kristianstad", "kits": None},
    # group E
    "barca": {
        "ehf": "caQUSFvFaPlT7EN8zrPZaA", "name": "FC Barcelona Handbol", "short": "Barça", "abbr": "BAR",
        "country": "ESP", "city": "Barcelona", "rank": 1, "coach": "Antonio Carlos Ortega",
        "arena": ("Palau Blaugrana", "Barcelona", 7585), "colors": ["#26559b", "#c32148", "#fff000"],
        "article": "FC Barcelona Handbol", "kits": ("fr", "FC Barcelone (handball)")},
    "dinamo-bucuresti": {
        "ehf": "ZkfCu81QMPee22wu_nX_jQ", "name": "CS Dinamo București", "short": "Dinamo", "abbr": "DIN",
        "country": "ROU", "city": "Bucharest", "rank": 1, "coach": "Paulo Pereira",
        "arena": ("Sala Polivalentă", "Bucharest", 5300), "colors": ["#ee2e34", "#ffffff"],
        "article": "CS Dinamo București (men's handball)", "kits": None},
    "sah-aarhus": {
        "ehf": "-lPesCzWVfLvHL3s76fx8A", "name": "Skanderborg Aarhus Håndbold", "short": "SAH Aarhus", "abbr": "SAH",
        "country": "DEN", "city": "Aarhus", "rank": 2, "coach": "Nick Rasmussen",
        "arena": ("Djurslands Bank Arena", "Aarhus", 5001), "colors": ["#1e2952", "#f4f5fa"],
        "article": "Skanderborg AGF Håndbold", "kits": ("en", "Skanderborg AGF Håndbold")},
    "montpellier": {
        "ehf": "Iu6YXzV9GiRCnfLxHe7HuA", "name": "Montpellier Handball", "short": "Montpellier", "abbr": "MHB",
        "country": "FRA", "city": "Montpellier", "rank": 3, "coach": "Érick Mathé",
        "arena": ("FDI Stadium", "Montpellier", 3000), "colors": ["#004080", "#ffffff"],
        "article": "Montpellier Handball", "kits": ("de", "Montpellier Handball")},
    # group F
    "magdeburg": {
        "ehf": "zKttAiKCyYIIy_T_l4gBLQ", "name": "SC Magdeburg", "short": "SC Magdeburg", "abbr": "SCM",
        "country": "GER", "city": "Magdeburg", "rank": 1, "coach": "Bennet Wiegert",
        "arena": ("GETEC Arena", "Magdeburg", 6600), "colors": ["#088a08", "#ffffff", "#e2001a"],
        "article": "SC Magdeburg", "kits": ("de", "SC Magdeburg (Handball)")},
    "kielce": {
        "ehf": "puFBDRyrok_Gc2X-z9Jq0w", "name": "Industria Kielce", "short": "Kielce", "abbr": "KCE",
        "country": "POL", "city": "Kielce", "rank": 1, "coach": "Krzysztof Lijewski",
        "arena": ("Hala Legionów", "Kielce", 4200), "colors": ["#ffdf09", "#0000ff", "#ffffff"],
        "article": "KS Iskra Kielce", "kits": ("en", "KS Iskra Kielce")},
    "kriens-luzern": {
        "ehf": "LfHsb32bxgz_4MPSx52yKQ", "name": "HC Kriens-Luzern", "short": "Kriens-Luzern", "abbr": "HCK",
        "country": "SUI", "city": "Kriens", "rank": 1, "coach": "Andy Schmid",
        "arena": ("Pilatus Arena", "Kriens", 4060), "colors": ["#2e64fe", "#ffffff"],
        "article": "HC Kriens-Luzern", "kits": ("en", "HC Kriens-Luzern")},
    "kolstad": {
        "ehf": "kZVHhs7nxEhEqyCf6iK_Sw", "name": "Kolstad Håndball", "short": "Kolstad", "abbr": "KOL",
        "country": "NOR", "city": "Trondheim", "rank": 1, "coach": "Christian Berge",
        "arena": ("Kolstad Arena", "Trondheim", 2500), "colors": ["#ff0000", "#ffffff"],
        "article": "Kolstad Håndball", "kits": ("fr", "Kolstad Håndball")},
}

# --------------------------------------------------------------------------------------------
# Decisions that the data alone cannot settle. A player is named as on the official site.
# --------------------------------------------------------------------------------------------

# First-team players kept without a match, or with one match sheet and no action, this season: injured, or on the
# current squad list of the club.
KEPT = {
    "partizan": ["Vanja Radivojevic", "Vukašin Babic", "Uroš Gugolj"],  # young players of a squad reduced in November
    "plock": ["Jakub Szyszko"],
    "melsungen": ["Timo Kastening"],
    "nantes": ["Romain Lagarde"],
    "vardar": ["Milan Bomaštar"],
    "zagreb": ["Haris Suljević", "Matwej Barbashynski"],
    "celje": ["Gašper Marguc"],
    "gog": ["William Enoch Dalby"],
    "kielce": ["Arkadiusz Moryto", "Szymon Sicko"],
    "kriens-luzern": ["Marko Milosavljevic"],
    "kolstad": ["Leon Owrenn Bronken"],
}
DROPPED = {
    "partizan": ["Yoav Lumbroso", "Nikola Crnoglavac"],  # both left the club in November 2026
    "porto": ["Pedro Filipe da Silva Antunes"],  # 21 players: third goalkeeper, one match
    "melsungen": ["Leander Altena"],  # 21 players: academy, no action
}
ADDED = {  # not registered on the official site, but in the current squad list of en.wikipedia.org
    "partizan": [{"first": "Filip", "last": "Kočanović", "num": 28, "nat": "SRB", "pos": "CB", "pos2": [], "hand": None,
                  "born": None, "height": None, "weight": None, "caps": None, "natGoals": None, "stats": []}],
}

# Position and other positions, when the official one is missing or does not fit the other sources and the throws.
POSITIONS = {
    "Kristian Bach Bonefeld": ("CB", []),  # "Field Player", centre back on the official site in 2022-23
    "Quentin Fuchs": ("RB", []),  # "Back", right back in the squad table of de.wikipedia.org
    "Ben Zimmermann": ("LW", []),  # "Wing", left wing in the same table
    "Justin Müller": ("CB", ["RB"]),  # centre back in the same table
    "Valentin Wolfisberg": ("CB", ["LB", "LW"]),  # centre back in the same table; 12 of his 14 goals from the left wing
    "Michał Olejniczak": ("CB", ["LB"]),  # official "Left Wing", but no throw from the wing in two seasons
    "Mattéo Fadhuile": ("CB", []),  # the same; centre back in the French league
    "Blaž Janc": ("RB", ["RW"]),  # no throw from the wing in two seasons
}

# Usual names, when the rule of usual_name() is not enough: articles, squad lists of clubs and national teams.
NAMES = {
    "Thiagus Petrus Gonçalves dos Santos": ("Thiagus", "Petrus"),
    "Hákun av Teigum": ("Hákun West", "av Teigum"),
    "Niklas Landin": ("Niklas", "Landin"),
    "Magnus Landin": ("Magnus", "Landin"),
    "Mads Hoxer": ("Mads", "Hoxer"),
    "Steven Plucnar Jacobsen": ("Steven", "Plucnar Jacobsen"),
    "Ionuț Iancu": ("Ionuț", "Iancu"),
    "Olafur Andres Gudmundsson": ("Ólafur", "Guðmundsson"),
    "Niko Petrovic": ("Niko", "Petrović"),
    "Mateja Dodic": ("Mateja", "Dodić"),
    "Luka Kacicnik": ("Luka", "Kačičnik"),
    "Matwej Barbashynski": ("Matvei", "Barbashinski"),
    "Henrique Reis Veiga de Magalhães": ("Henrique", "Magalhães"),
}

# --------------------------------------------------------------------------------------------
# Download: cache first, about one request per second and per host
# --------------------------------------------------------------------------------------------

OFFLINE = False
_last_request: dict[str, float] = {}


class Missing(Exception):
    """A page that is neither in the cache nor reachable."""


def request(url: str, delay: float) -> bytes:
    host = urllib.parse.urlsplit(url).hostname
    wait = 2.0
    for _ in range(14):
        pause = _last_request.get(host, 0) + delay - time.monotonic()
        if pause > 0:
            time.sleep(pause)
        try:
            query = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(query, timeout=60) as answer:
                body = answer.read()
            _last_request[host] = time.monotonic()
            return body
        except urllib.error.HTTPError as error:
            if error.code in (400, 404):
                raise Missing(f"HTTP {error.code} {url}") from None
            asked = error.headers.get("Retry-After", "")
            pause = max(wait, float(asked) + 1 if asked.isdigit() else 0)
            reason = f"HTTP {error.code}"
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            pause, reason = wait, type(error).__name__
        _last_request[host] = time.monotonic()
        print(f"  {reason}, new try in {pause:.0f} s: {url[:110]}", flush=True)
        time.sleep(pause + random.uniform(0, 2))
        wait = min(wait * 1.6, 90)
    raise Missing(url)


def write(path: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    part.write_bytes(body)
    part.replace(path)


def cached(name: str, url: str) -> bytes:
    path = CACHE / name
    if not path.exists():
        if OFFLINE:
            raise Missing(name)
        write(path, request(url, delay=1.05))
    return path.read_bytes()


# --------------------------------------------------------------------------------------------
# ehfcl.eurohandball.com
# --------------------------------------------------------------------------------------------

# Values of the data-competition-id, data-round-id and data-content-id attributes of a club page.
COMPETITIONS = {
    "2026-27": {"competitionId": "-Gd1tlJGDXtuVGsp4I0Chg", "roundId": "mKF-nVO-0a1TuaMVJVroGg", "contentId": "138672"},
    "2025-26": {"competitionId": "4SK1VAYlyqjGDN6v33hXwg", "roundId": "2arPxodOis6NbIV3wIy_SQ", "contentId": "124710"},
}
EHF_POSITIONS = {
    "Goalkeeper": "GK", "Left Wing": "LW", "Left Back": "LB", "Centre Back": "CB", "Right Back": "RB",
    "Right Wing": "RW", "Line Player": "PV",
}
EHF_COUNTRIES = {"FAR": "FRO"}  # code of the federation -> code of the project


def service(name: str, route: str, **parameters: str) -> dict:
    return json.loads(cached(name, f"{EHF}/umbraco/api/{route}?" + urllib.parse.urlencode({**parameters, "culture": "en-US"})))


def club_ids(season: str) -> list[str]:
    """Ids of the clubs of a season, in the order of the page that lists them."""
    page = cached(f"clubs-{season}.html", f"{EHF}/men/{season}/clubs/").decode("utf-8")
    links = re.findall(rf'href="/men/{season}/clubs/details/([^"/]+)/', page)
    return list(dict.fromkeys(html.unescape(link) for link in links))


def registered(season: str, club: str) -> dict[str, list[dict]]:
    """Lists "goalKeepers", "players", "playersLeft" and "officials" of a club (official id)."""
    lists = service(f"squad-{season}-{club}.json", "clubdetailsapi/Players", clubId=club, **COMPETITIONS[season])
    return {name: lists.get(name) or [] for name in ("goalKeepers", "players", "playersLeft", "officials")}


def details(season: str, person: str) -> dict:
    """Matches and totals of a person in the competition."""
    return service(f"person-{season}-{person}.json", "personapi/GetPersonDetails", playerId=person,
                   competitionId=COMPETITIONS[season]["competitionId"], contentId="138674")


@functools.lru_cache(maxsize=None)
def persons(season: str) -> frozenset[str]:
    """Ids of all the players registered during a season."""
    return frozenset(entry["person"]["id"] for club in club_ids(season) for name, entries in registered(season, club).items()
                     if name != "officials" for entry in entries)


def download_ehf() -> None:
    clubs = set(club_ids(CURRENT))
    if clubs != {club["ehf"] for club in CLUBS.values()}:
        sys.exit("the clubs of the official site are not those of the table CLUBS")
    wanted = [(CURRENT, person) for person in sorted(persons(CURRENT))]
    wanted += [(season, person) for season in SEASONS[1:] for person in sorted(persons(CURRENT) & persons(season))]
    for number, (season, person) in enumerate(wanted, 1):
        details(season, person)
        if number % 100 == 0 or number == len(wanted):
            print(f"  official site: {number}/{len(wanted)} players", flush=True)


def group_of(club: str) -> str:
    """Group of a club, read on the match sheets of the group phase."""
    lists = registered(CURRENT, club)
    for entry in lists["players"] + lists["goalKeepers"]:
        for score in details(CURRENT, entry["person"]["id"])["scores"] or []:
            match = score["match"]
            sides = {match[side]["team"]["id"] for side in ("homeTeam", "guestTeam")}
            if club in sides and match["comp"]["round"]["name"] == "Group Phase":
                return match["comp"]["group"]["name"]
    raise Missing(f"group of {club}")


ACTIONS = ("goals", "shots", "assists", "technicalFouls", "stealsCount", "blocks", "twoMinutePenalties", "warnings",
           "disqualifications", "saves", "receivedShots")


def total(season: str, person: str) -> dict | None:
    """Totals of a season, None for a player who was on no match sheet."""
    if person not in persons(season):
        return None
    answer = details(season, person)
    # Coaches registered as reserve players have "matches" too, but no match sheet.
    return answer["totalScore"] if answer["scores"] else None


def has_played(score: dict | None) -> bool:
    """On two match sheets or more, or on one with at least one action: a match sheet also lists the substitutes."""
    return bool(score) and (score["matchesPlayed"] >= 2 or any(score[action] for action in ACTIONS))


def season_line(season: str, person: str, keeper: bool) -> dict | None:
    """Statistics of a season with the names of docs/DATA.md.

    matches    number of match sheets, bench included (the site gives no playing time)
    turnovers  field "technicalFouls": all the lost balls, bad passes included ("turnovers" is a part of it)
    """
    score = total(season, person)
    if not score:
        return None
    # A few matches have no action by action report: then the goals are known, but nothing else.
    reported = not (score["goals"] and not score["shots"])
    known = lambda key: score[key] if reported else None  # noqa: E731
    line = {
        "season": season, "comp": "ehfcl", "matches": score["matchesPlayed"], "goals": score["goals"],
        "shots": score["shots"] if score["shots"] >= score["goals"] else None,
        "sevenGoals": known("goals7m"), "sevenShots": known("shots7m"), "assists": known("assists"),
        "turnovers": known("technicalFouls"), "steals": known("stealsCount"), "blocks": known("blocks"),
        "twoMin": score["twoMinutePenalties"], "saves": None, "savePct": None, "savesOn7m": None,
        "index": None, "indexName": None,
    }
    if keeper:
        faced, saved = score["receivedShots"], score["saves"]
        line.update(saves=saved, savePct=round(100 * saved / faced, 1) if faced else None, savesOn7m=score["saves7M"])
        field = {"six": score["saves6M"], "nine": score["saves9M"]}
        line["detail"] = {
            "conceded": score["receivedGoals"], "shotsFaced": faced, "sevenFaced": score["received7mShots"],
            "savesByZone": {**field, "wing": score["savesOnField"] - sum(field.values())},
        }
    elif reported and line["shots"] is not None:
        line["detail"] = {"goalsByZone": goals_by_zone(score), "fastBreakGoals": score["fastBreakGoals"],
                          "breakThroughGoals": score["breakthroughGoals"]}
    return line


def goals_by_zone(score: dict) -> dict | None:
    """[goals, throws] from each zone, 7 m throws excluded.

    "six" is all that comes neither from 9 m nor from the wings. The field "goals6m" is not used: in 2026-27 the
    site gives no zone to the goals of the line players, but it still counts their missed throws at 6 m.
    """
    zones = {"nine": [score["goals9m"], score["shots9m"]],
             "leftWing": [score["goalsFromLeftWing"], score["shotsFromLeftWing"]],
             "rightWing": [score["goalsFromRightWing"], score["shotsFromRightWing"]]}
    goals = score["goals"] - score["goals7m"] - sum(zone[0] for zone in zones.values())
    shots = score["shots"] - score["shots7m"] - sum(zone[1] for zone in zones.values())
    # In a few match reports the zones contradict the total.
    return {"six": [goals, shots], **zones} if 0 <= goals <= shots else None


# --------------------------------------------------------------------------------------------
# Wikipedia: up to 50 articles per request, one cache file per title
# --------------------------------------------------------------------------------------------

def fold(text: str) -> str:
    """Lower case without accents, used to compare names."""
    text = text.translate(str.maketrans({"ø": "o", "Ø": "O", "đ": "d", "Đ": "D", "ł": "l", "Ł": "L", "ß": "ss", "æ": "ae",
                                         "Æ": "Ae", "œ": "oe", "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "ı": "i",
                                         "’": "'", "`": "'"}))
    text = unicodedata.normalize("NFKD", text)
    return "".join(c for c in text if not unicodedata.combining(c)).lower()


def tokens(name: str) -> list[str]:
    return [token for token in re.split(r"[^a-z0-9]+", fold(name)) if token]


def wiki_file(lang: str, title: str) -> Path:
    readable = "-".join(tokens(title))[:60]
    return CACHE / "wikipedia" / lang / f"{readable}-{hashlib.sha1(title.encode()).hexdigest()[:10]}.json"


def wiki_query(lang: str, parameters: dict[str, str]) -> dict:
    """Answer of the API. An error may come with HTTP 200: it must not be taken for "no such article"."""
    parameters = {"action": "query", "format": "json", "formatversion": "2", **parameters}
    url = f"https://{lang}.wikipedia.org/w/api.php?" + urllib.parse.urlencode(parameters)
    for _ in range(5):
        answer = json.loads(request(url, 2.0))
        if "query" in answer:
            return answer
        print(f"  error of {lang}.wikipedia.org: {answer.get('error', {}).get('code')}", flush=True)
        time.sleep(10)
    raise Missing(url[:110])


def wiki_pages(lang: str, titles: list[str]) -> dict[str, dict]:
    """Requested title -> {"title", "text"}; "text" is None when there is no such article."""
    titles = list(dict.fromkeys(title for title in titles if title))
    missing = [title for title in titles if not wiki_file(lang, title).exists()]
    if missing and OFFLINE:
        raise Missing(f"{len(missing)} articles of {lang}.wikipedia.org, such as {missing[0]}")
    for start in range(0, len(missing), 50):
        batch = missing[start:start + 50]
        query = {"prop": "revisions", "rvprop": "content", "rvslots": "main", "redirects": "1", "titles": "|".join(batch)}
        texts, moved, more = {}, {}, {}
        while True:
            answer = wiki_query(lang, {**query, **more})
            result = answer["query"]
            for step in ("normalized", "redirects"):
                moved.update({move["from"]: move["to"] for move in result.get(step, [])})
            for page in result.get("pages", []):
                if page.get("revisions"):
                    texts[page["title"]] = page["revisions"][0]["slots"]["main"]["content"]
            more = answer.get("continue")
            if not more:
                break
        for title in batch:
            target = title
            for _ in range(3):
                target = moved.get(target, target)
            page = {"title": target, "text": texts.get(target)}
            write(wiki_file(lang, title), json.dumps(page, ensure_ascii=False).encode("utf-8"))
        print(f"  {lang}.wikipedia.org: {min(start + 50, len(missing))}/{len(missing)} titles", flush=True)
    return {title: json.loads(wiki_file(lang, title).read_text(encoding="utf-8")) for title in titles}


def wiki_links(lang: str, titles: list[str], target: str) -> dict[str, str | None]:
    """Title of an article -> title of the same article in another language."""
    def path(title: str) -> Path:
        return wiki_file(lang, title).with_suffix(f".to-{target}.json")

    titles = list(dict.fromkeys(titles))
    missing = [title for title in titles if not path(title).exists()]
    if missing and OFFLINE:
        raise Missing(f"links from {lang}.wikipedia.org to {target}, such as {missing[0]}")
    for start in range(0, len(missing), 50):
        batch = missing[start:start + 50]
        answer = wiki_query(lang, {"prop": "langlinks", "lllang": target, "lllimit": "max", "titles": "|".join(batch)})
        found = {page["title"]: link["title"] for page in answer["query"]["pages"] for link in page.get("langlinks", [])}
        for title in batch:
            write(path(title), json.dumps(found.get(title), ensure_ascii=False).encode("utf-8"))
        print(f"  {lang}.wikipedia.org, links to {target}: {min(start + 50, len(missing))}/{len(missing)}", flush=True)
    return {title: json.loads(path(title).read_text(encoding="utf-8")) for title in titles}


def clean(text: str) -> str:
    """Wikitext without comments and references."""
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text = re.sub(r"<ref[^<>]*/>|<ref.*?</ref>", "", text, flags=re.S | re.I)
    return re.sub(r"&nbsp;|&#160;|\{\{(?:nbsp|0[^{}]*)\}\}", " ", text)


def plain(text: str) -> str:
    """Links and simple formatting -> text."""
    text = re.sub(r"\[\[(?:[^\[\]|]*\|)?([^\[\]]*)\]\]", r"\1", text)
    return " ".join(re.sub(r"'{2,}|<[^<>]+>", " ", text).split())


def template_parts(text: str, start: int) -> list[str]:
    """Name and parameters of the template that starts at a position."""
    parts, depth, begin, index = [], 0, start + 2, start
    while index < len(text):
        pair = text[index:index + 2]
        if pair in ("{{", "[["):
            depth, index = depth + 1, index + 2
        elif pair in ("}}", "]]"):
            depth -= 1
            if depth == 0:
                break
            index += 2
        else:
            if text[index] == "|" and depth == 1:
                parts.append(text[begin:index])
                begin = index + 1
            index += 1
    return [part.strip() for part in [*parts, text[begin:index]]]


BOXES = {"de": "Infobox Handballer", "en": "Infobox handball biography", "fr": "Infobox Handballeur"}


def infobox(lang: str, text: str) -> dict[str, str]:
    """Parameters of the box of a player article, keys in lower case; empty when it is another kind of article."""
    match = re.search(r"\{\{\s*" + BOXES[lang].replace(" ", "[ _]") + r"\s*[|\n]", text, re.I)
    if not match:
        return {}
    fields = {}
    for part in template_parts(text, match.start())[1:]:
        key, equal, value = part.partition("=")
        if equal:
            fields.setdefault(key.strip().lower(), value.strip())
    return fields


MONTHS = {}
for _names in ("januar februar märz april mai juni juli august september oktober november dezember",
               "january february march april may june july august september october november december",
               "janvier février mars avril mai juin juillet août septembre octobre novembre décembre"):
    MONTHS.update({name: number for number, name in enumerate(_names.split(), 1)})


def read_date(text: str) -> str | None:
    """First full date: {{Alter|1997|11|5}}, {{birth date and age|1997|11|5}}, {{date de naissance|5|11|1997}}, 5. November 1997."""
    for match in re.finditer(r"\{\{[^{}|]*\|([^{}]*)\}\}", text):
        values = [value.strip().lower() for value in match.group(1).split("|") if value.strip() and "=" not in value]
        values = [str(MONTHS.get(value, value)) for value in values][:3]
        if len(values) == 3 and all(value.isdigit() for value in values):
            year, month, day = map(int, values if len(values[0]) == 4 else reversed(values))
            if year > 1900 and 1 <= month <= 12 and 1 <= day <= 31:
                return f"{year:04}-{month:02}-{day:02}"
    match = re.search(r"(\d{1,2})(?:\.|er)?\s+([^\W\d]+)\s+(\d{4})", plain(text))
    if match and match.group(2).lower() in MONTHS:
        return f"{match.group(3)}-{MONTHS[match.group(2).lower()]:02}-{int(match.group(1)):02}"
    return None


def read_height(text: str) -> int | None:
    match = re.search(r"\b([12])[.,](\d{1,2})\b", text)
    if match:
        height = 100 * int(match.group(1)) + int(match.group(2).ljust(2, "0"))
    else:
        match = re.search(r"\b(1[6-9]\d|2[0-2]\d)\b", text)
        height = int(match.group(1)) if match else 0
    return height if 160 <= height <= 225 else None


POSITION_WORDS = {
    "GK": r"\bTW\b|goal\s?keeper|gardien|torwart|torhüter", "LW": r"\bLA\b|left.wing|ailier gauche|(?:links|flügel).{0,3}außen",
    "RW": r"\bRA\b|right.wing|ailier droit|rechtsaußen|flügel rechts", "LB": r"\bRL\b|left.back|arrière gauche",
    "RB": r"\bRR\b|right.back|arrière droit", "CB": r"\bRM\b|cent(?:re|er|ral).back|middle.back|playmaker|demi.centre",
    "PV": r"\bK[ML]\b|pivot|line.player|kreis",
}


def read_positions(text: str) -> list[str]:
    """Positions in the order of the text."""
    found = [(match.start(), code) for code, words in POSITION_WORDS.items() if (match := re.search(words, plain(text), re.I))]
    return [code for _, code in sorted(found)]


def read_hand(lang: str, box: dict[str, str], text: str) -> str | None:
    """Throwing hand: field of the German box, otherwise a clear mention in the text of the article."""
    field = box.get("wurfhand", "").lower()
    left, right = "links" in field, "rechts" in field
    if not left and not right:
        words = {"de": ("linkshänder", "rechtshänder"), "en": ("left-handed", "right-handed"), "fr": ("gaucher", "droitier")}[lang]
        left, right = (word in text.lower() for word in words)
    return None if left == right else "L" if left else "R"


NOT_SENIOR = re.compile(r"jugend|junior|jeune|youth|cadet|espoir|beach|universit|moins de|under|\bU[- ]?\d\d", re.I)


def read_caps(lang: str, box: dict[str, str]) -> tuple[int, int | None] | None:
    """Matches and goals for the last senior national team."""
    if lang == "de":
        rows = list(zip(*(re.split(r"<br\s*/?>", box.get(key, "")) for key in ("nationalmannschaft", "länderspiele (tore)"))))
    elif lang == "en":
        rows = [(box.get(f"national_team{n}", ""), f"{box.get(f'national_caps{n}', '')} ({box.get(f'national_goals{n}', '')})")
                for n in range(1, 7)]
    else:
        value = box.get("sélection nationale", "")
        cells = template_parts(value, value.find("{{"))[1:] if "colonnes" in value else []
        rows = [(cells[n + 1], cells[n + 2]) for n in range(0, len(cells) - 2, 3)]
    result = None
    for team, count in rows:
        match = re.search(r"(\d+)[^\d(]*(?:\([^\d)]*(\d+)?)?", re.sub(r"\{\{0\|?0*\}\}|\{\{nobr\|", "", plain(count)))
        if team.strip() and match and not NOT_SENIOR.search(team):
            result = int(match.group(1)), int(match.group(2)) if match.group(2) else None
    return result


def latest_caps(said: dict[str, dict]) -> tuple[int | None, int | None]:
    """Matches and goals for the national team: the German article is the most often updated, another one is only
    preferred when it has more of both."""
    best = None, None
    for lang in LANGUAGES:
        pair = said[lang]["caps"] if lang in said else None
        if pair and (best[0] is None or pair[0] >= best[0] and (pair[1] or 0) >= (best[1] or 0)):
            best = pair
    return best


def without_brackets(title: str) -> str:
    return re.sub(r"\s*\(.*\)$", "", title)


def read_article(lang: str, page: dict) -> dict:
    """What an article says about a player."""
    text = clean(page["text"])
    box = infobox(lang, text)
    field = {"de": ("geburtstag", "länge", "gewicht", "position"), "en": ("birth_date", "height", "weight", "position"),
             "fr": ("date de naissance", "taille", "poids", "poste")}[lang]
    born, height, weight, position = (box.get(key, "") for key in field)
    kilograms = re.search(r"\b(\d{2,3})\b", weight)
    return {
        "name": without_brackets(page["title"]), "born": read_date(born), "height": read_height(height),
        "weight": int(kilograms.group(1)) if kilograms else None,
        "positions": read_positions(position + " / " + box.get("zweitposition", "")),
        "hand": read_hand(lang, box, text), "caps": read_caps(lang, box),
    }


SQUAD_TITLE = re.compile(r"^(=+)\s*(?:Current squad|Squad|Current team|Team roster|Players)[^=\n]*=+\s*$", re.M | re.I)


@functools.lru_cache(maxsize=None)
def english_squad(article: str) -> list[dict]:
    """Squad list of the English article of a club: number, usual name, linked article, position (title of the group)."""
    text = clean(wiki_pages("en", [article])[article]["text"])
    title = SQUAD_TITLE.search(text)
    if not title:
        return []
    end = re.search(rf"^={{2,{len(title.group(1))}}}[^=]", text[title.end():], re.M)
    rows, group = [], []
    for line in text[title.end():title.end() + end.start() if end else len(text)].splitlines():
        if line.startswith((";", "'''")):
            group = read_positions(line)
        match = re.match(r"\*\s*(?:\{\{0\}\})?\s*(\d+)\s*(.*)", line)
        if not match or re.search(r"\((?:GK|LW|RW|LB|RB|CB|LP|P)\)", line):  # other lists of the section: transfers
            continue
        rest = re.sub(r"\{\{(?:flag ?icon|flagdeco|0)[^{}]*\}\}|\(?\[\[(?:File|Image|Captain)[^\[\]]*\]\]\)?", "", match.group(2), flags=re.I)
        link = re.search(r"\[\[:?(?:([a-z]{2}):)?([^\[\]|]+)(?:\|([^\[\]]*))?\]\]", rest)
        other = re.search(r"\{\{ill\|([^{}|]+)\|([^{}|]+)(?:\|lt=([^{}|]*))?", rest, re.I)
        if link:
            lang, target, name = link.group(1) or "en", link.group(2).strip(), link.group(3) or link.group(2)
        elif other:
            lang, target, name = other.group(2), other.group(1).strip(), other.group(3) or other.group(1)
        else:
            lang, target, name = None, None, re.sub(r"\[\[.*?\]\]|\(.*?\)|\[.*?\]|\{\{.*?\}\}", "", rest)
        rows.append({"num": int(match.group(1)), "name": " ".join(without_brackets(name).split()),
                     "link": (lang, target) if target else None, "pos": group[0] if group else None})
    return rows


def squad_row(entry: dict, rows: list[dict]) -> dict | None:
    """Line of the English squad list about a registered player."""
    words = set(tokens(entry["person"]["firstName"] + " " + entry["person"]["lastName"]))
    best, best_score = None, 1.0
    for row in rows:
        common = len(words & set(tokens(row["name"])))
        score = common + (0.5 if str(row["num"]) == entry["shirtNumber"] else 0)
        if common and score > best_score:
            best, best_score = row, score
    return best


def official_name(person: dict) -> str:
    return " ".join(f"{person['firstName']} {person['lastName']}".split())


def registered_players(club: dict) -> list[dict]:
    """Current squad of the official site, without the players who have left."""
    lists = registered(CURRENT, club["ehf"])
    return lists["goalKeepers"] + lists["players"]


def link_articles() -> dict[str, dict[str, dict]]:
    """Official id of a player -> {language: article}. An article is accepted when the birth date is the same."""
    people = {}
    for club_id, club in CLUBS.items():
        rows = english_squad(club["article"])
        for entry in choose(club_id):
            row = squad_row(entry, rows)
            name = official_name(entry["person"])
            people[entry["person"]["id"]] = {
                "born": entry["person"]["dateOfBirth"][:10], "names": list(dict.fromkeys([name, row["name"]] if row else [name])),
                "link": row["link"] if row else None}
    linked = {person: {} for person in people}

    def look_up(lang: str, wanted: dict[str, list[str]]) -> None:
        pages = wiki_pages(lang, [title for titles in wanted.values() for title in titles])
        for person, titles in wanted.items():
            for title in titles:
                page = pages[title]
                if page["text"] and lang not in linked[person] and read_article(lang, page)["born"] == people[person]["born"]:
                    linked[person][lang] = page

    for lang in LANGUAGES:
        wanted = {}
        for person, known in people.items():
            titles = [known["link"][1]] if known["link"] and known["link"][0] == lang else []
            for name in known["names"]:
                name = re.sub(r"[\[\]{}|#<>]", "", name)
                titles += [name, f"{name} (Handballspieler)"] if lang == "de" else [name]
            wanted[person] = titles
        look_up(lang, wanted)
    for source in ("en", "fr"):  # German articles under another title: they are the ones that give the throwing hand
        known = {person: pages[source]["title"] for person, pages in linked.items() if source in pages and "de" not in pages}
        links = wiki_links(source, sorted(known.values()), "de")
        look_up("de", {person: [links[title]] for person, title in known.items() if links[title]})
    return linked


def download_wiki() -> None:
    linked = link_articles()
    for club in CLUBS.values():
        club_kits(club["kits"])
    known = sum(bool(pages) for pages in linked.values())
    print(f"Wikipedia: {known} of {len(linked)} players have an article", flush=True)


# --------------------------------------------------------------------------------------------
# Build data/raw/ehfcl.json
# --------------------------------------------------------------------------------------------

ORDER = ["GK", "LW", "LB", "CB", "RB", "RW", "PV"]
COUNTRIES = set("""FRA GER DEN ESP SWE NOR ISL POR CRO SLO SRB BIH MNE MKD HUN POL CZE SVK AUT SUI NED BEL ITA ROU BLR RUS
UKR LTU LAT EST FIN FRO GRE TUR ISR EGY TUN ALG MAR ANG CPV GUI CGO CMR CIV SEN NGR BRA ARG CHI URU PAR CUB MEX USA CAN JPN
KOR CHN QAT BRN KSA KUW IRI UAE AUS NZL KOS GEO MDA LUX GBR IRL COL""".split())

NOTES: list[str] = []


def note(text: str) -> None:
    """Point to review by hand, printed with --report."""
    NOTES.append(text)


def usual_name(person: dict, row: dict | None, pages: dict[str, dict]) -> tuple[str, str]:
    """Usual first and last names: English spelling first, which transcribes Cyrillic names like the clubs do."""
    official = official_name(person)
    if official in NAMES:
        return NAMES[official]
    known = [pages[lang]["title"] for lang in ("en", "fr") if lang in pages]
    if row:
        known.insert(1 if "en" in pages else 0, row["name"])
    if "de" in pages and person["nationAbbreviation"] not in ("BLR", "RUS", "UKR"):
        known.append(pages["de"]["title"])
    known = [without_brackets(name).replace("’", "'") for name in [*known, official]]
    # the same name may be written with and without its accents
    same = [name for name in known if tokens(name) == tokens(known[0])]
    words = max(same, key=lambda name: sum(ord(letter) > 127 for letter in name)).split()
    if len(words) < 2:
        words = official.split()
    first, last = set(tokens(person["firstName"])), set(tokens(person["lastName"]))

    def fit(cut: int) -> int:
        return (sum(bool(first & set(tokens(word))) for word in words[:cut])
                + sum(bool(last & set(tokens(word))) for word in words[cut:]))

    # A middle name goes with the first name. Icelanders have one patronymic: all the other words are first names.
    cut = len(words) - 1 if person["nationAbbreviation"] == "ISL" else max(range(1, len(words)), key=lambda cut: (fit(cut), cut))
    return " ".join(words[:cut]), " ".join(words[cut:])


def number(value, low: int, high: int) -> int | None:
    """Plausible whole number, None for the "0", "-" and "" of the official site."""
    value = str(value or "").strip()
    return int(value) if value.isdigit() and low <= int(value) <= high else None


def describe(club_id: str, entry: dict, row: dict | None, pages: dict[str, dict]) -> dict:
    """Merge what the sources say about a player."""
    person = entry["person"]
    official = official_name(person)
    first, last = usual_name(person, row, pages)
    label = f"{club_id}: {first} {last} [{official}]"
    said = {lang: read_article(lang, page) for lang, page in pages.items()}

    # position: the one that most sources give, the official one when they disagree
    main = [EHF_POSITIONS.get(entry["playingPosition"]), row["pos"] if row else None]
    main += [article["positions"][0] for article in said.values() if article["positions"]]
    main = [code for code in main if code]
    every = Counter(main) + Counter(code for article in said.values() for code in article["positions"][1:])
    position = max(dict.fromkeys(main), key=main.count) if main else None
    others = [code for code, _ in every.most_common() if code != position]
    if official in POSITIONS:
        position, others = POSITIONS[official]
    elif len(set(main)) > 1 or not EHF_POSITIONS.get(entry["playingPosition"]):
        note(f"position  {label}: official {entry['playingPosition']}, list {row and row['pos']}, "
             f"articles { {lang: article['positions'] for lang, article in said.items()} } -> {position} {others}")
    others = [] if position == "GK" else [code for code in others if code != "GK"][:2]

    hands = {lang: article["hand"] for lang, article in said.items() if article["hand"]}
    if len(set(hands.values())) > 1:
        note(f"hand      {label}: {hands}")
    hand = next(iter(hands.values()), None)

    height = number(person["height"], 160, 225)
    heights = {lang: article["height"] for lang, article in said.items() if article["height"]}
    if height and heights and min(abs(other - height) for other in heights.values()) >= 4:
        note(f"height    {label}: official {height}, articles {heights}")
    weight = number(person["weight"], 60, 150)
    caps = latest_caps(said)
    nation = EHF_COUNTRIES.get(person["nationAbbreviation"], person["nationAbbreviation"])
    stats = [season_line(season, person["id"], position == "GK") for season in SEASONS]
    return {
        "first": first, "last": last, "num": number(entry["shirtNumber"], 1, 99) or (row["num"] if row else None),
        "nat": nation, "pos": position, "pos2": others, "hand": hand, "born": person["dateOfBirth"][:10],
        "height": height or next(iter(heights.values()), None),
        "weight": weight or next((article["weight"] for article in said.values() if article["weight"]), None),
        "caps": caps[0], "natGoals": caps[1], "stats": [line for line in stats if line],
    }


def club_kits(source: tuple[str, str] | None) -> dict | None:
    """Colours of the home and away kits in the first infobox of a club article (same format as data/raw/hbl.json)."""
    if not source:
        return None
    lang, title = source
    text = clean(wiki_pages(lang, [title])[title]["text"])

    def colour(key: str) -> str | None:
        match = re.search(rf"\|\s*{key}\s*=[ \t]*#?([0-9A-Fa-f]{{6}}|[0-9A-Fa-f]{{3}})\s*[|\n]", text)
        if not match:
            return None
        value = match.group(1).lower()
        return "#" + (value if len(value) == 6 else "".join(2 * digit for digit in value))

    return {name: {"shirt": colour(f"body{n}"), "sleeves": colour(f"leftarm{n}"), "shorts": colour(f"shorts{n}")}
            for n, name in ((1, "home"), (2, "away"))}


def importance(person: str) -> float:
    """How much a player counts in the team: matches, goals and shots faced, last season for a quarter."""
    value = 0.0
    for season, weight in zip(SEASONS, (1, 0.25)):
        score = total(season, person)
        if score:
            value += weight * (score["matchesPlayed"] + 0.5 * score["goals"] + 0.2 * score["receivedShots"])
    return value


def choose(club_id: str) -> list[dict]:
    """First team: who played in the competition this season, plus the injured or lent players of the table KEPT."""
    kept, out = KEPT.get(club_id, []), DROPPED.get(club_id, [])
    entries = registered_players(CLUBS[club_id])
    names = [official_name(entry["person"]) for entry in entries]
    for name in [*kept, *out]:
        if name not in names:
            sys.exit(f"{club_id}: {name} of the table KEPT or DROPPED is not registered")
    squad = [entry for entry, name in zip(entries, names)
             if name not in out and (name in kept or has_played(total(CURRENT, entry["person"]["id"])))]
    keepers = sorted((entry for entry in squad if entry["playingPosition"] == "Goalkeeper"),
                     key=lambda entry: -importance(entry["person"]["id"]))
    for rank, entry in enumerate(keepers):
        score = total(CURRENT, entry["person"]["id"])
        if official_name(entry["person"]) not in kept and (rank >= MAX_KEEPERS or rank == 2 and score["receivedShots"] < 5):
            squad.remove(entry)
    return squad


def build_team(club_id: str, linked: dict[str, dict[str, dict]]) -> dict:
    club, rows = CLUBS[club_id], english_squad(CLUBS[club_id]["article"])
    players = []
    for entry in sorted(choose(club_id), key=lambda entry: -importance(entry["person"]["id"])):
        players.append(describe(club_id, entry, squad_row(entry, rows), linked[entry["person"]["id"]]))
    players += ADDED.get(club_id, [])
    players.sort(key=lambda player: ORDER.index(player["pos"]) if player["pos"] else len(ORDER))
    arena, city, capacity = club["arena"]
    return {
        "id": club_id, "name": club["name"], "short": club["short"], "abbr": club["abbr"], "kind": "club",
        "country": club["country"], "city": club["city"], "coach": club["coach"],
        "arena": {"name": arena, "city": city, "capacity": capacity}, "colors": club["colors"], "kits": club_kits(club["kits"]),
        "group": group_of(club["ehf"]), "lastSeason": {"rank": club["rank"]}, "players": players,
    }


def check(teams: list[dict]) -> list[str]:
    """Differences with docs/DATA.md; the file is written only when there is none."""
    errors = []
    if len(teams) != 24 or sorted(Counter(team["group"] for team in teams).items()) != [(group, 4) for group in "ABCDEF"]:
        errors.append("24 clubs in 6 groups of 4 are expected")
    if len({team["abbr"] for team in teams}) != len(teams):
        errors.append("two clubs have the same code")
    seen: dict[tuple, str] = {}
    for team in teams:
        players, label = team["players"], team["id"]
        positions = Counter(player["pos"] for player in players)
        numbers = Counter(player["num"] for player in players if player["num"] is not None)
        if len(team["short"]) > 14 or not re.fullmatch(r"[A-Z]{3}", team["abbr"]) or team["country"] not in COUNTRIES:
            errors.append(f"{label}: short name, code or country")
        if not all(re.fullmatch(r"#[0-9a-f]{6}", color) for color in team["colors"]):
            errors.append(f"{label}: colours {team['colors']}")
        if not MIN_PLAYERS <= len(players) <= MAX_PLAYERS or not 2 <= positions["GK"] <= MAX_KEEPERS:
            errors.append(f"{label}: {len(players)} players, {positions['GK']} goalkeepers")
        if set(ORDER) - set(positions):
            errors.append(f"{label}: nobody at {sorted(set(ORDER) - set(positions))}")
        if max(numbers.values()) > 1:
            errors.append(f"{label}: shirt numbers used twice {[key for key, count in numbers.items() if count > 1]}")
        for player in players:
            name = f"{label}: {player['first']} {player['last']}"
            key = (player["born"], *tokens(f"{player['first']} {player['last']}"))
            if key in seen:
                errors.append(f"{name} is also in {seen[key]}")
            seen[key] = label
            born = player["born"]
            if (not player["first"] or not player["last"] or player["nat"] not in COUNTRIES or player["pos"] not in ORDER
                    or not set(player["pos2"]) <= set(ORDER) - {player["pos"], "GK"} or player["hand"] not in ("L", "R", None)
                    or born is not None and not re.fullmatch(r"(19[78]\d|199\d|200\d|201[0-1])-\d\d-\d\d", born)):
                errors.append(f"{name}: identity {player}")
            for line in player["stats"]:
                for goals, shots in (("goals", "shots"), ("sevenGoals", "sevenShots")):
                    if line[shots] is not None and line[goals] > line[shots]:
                        errors.append(f"{name}: {line['season']} {goals} > {shots}")
                if (player["pos"] == "GK") != (line["saves"] is not None):
                    errors.append(f"{name}: goalkeeper statistics")
    return errors


def coverage(teams: list[dict]) -> str:
    players = [player for team in teams for player in team["players"]]

    def share(known) -> str:
        return f"{100 * sum(map(bool, map(known, players))) / len(players):.1f} %"

    parts = [f"{key} {share(lambda player, key=key: player[key] is not None)}"
             for key in ("born", "height", "weight", "hand", "num", "caps")]
    parts += [f"stats {season} {share(lambda player, season=season: any(line['season'] == season for line in player['stats']))}"
              for season in SEASONS]
    return f"{len(teams)} clubs, {len(players)} players: " + ", ".join(parts)


def report(teams: list[dict]) -> None:
    for team in teams:
        print(f"\n{team['id']} ({team['group']}), {team['coach']}, {len(team['players'])} players")
        for player in team["players"]:
            lines = {line["season"]: line for line in player["stats"]}
            text = "  ".join(
                f"{season[2:]}: {line['matches']} m, " + (f"{line['saves']} saves {line['savePct']} %" if player["pos"] == "GK"
                                                         else f"{line['goals']}/{line['shots']} {line['assists']} a")
                for season, line in lines.items())
            print(f"  {player['num'] or '-':>3} {player['pos'] or '??'} {'/'.join(player['pos2']):6}{player['hand'] or '?'} "
                  f"{player['first']} {player['last']}, {player['nat']} {player['born']} {player['height']}/{player['weight']} "
                  f"caps {player['caps']}/{player['natGoals']} | {text}")
    print("\nTo review:", *NOTES, sep="\n  ")


READ_ME = [
    "stats.matches: match sheets, bench included (the site gives no playing time)",
    "stats.turnovers: all the lost balls, bad passes included",
    "stats.index: null, the EHF publishes no index for this competition",
    "stats.detail.goalsByZone: [goals, throws] without the 7 m throws; six = neither from 9 m nor from the wings",
    "stats.detail.savesByZone: saves without the 7 m throws",
    "kits: colours stated in the infobox of a Wikipedia article, null when it only shows a picture of the shirt",
]


def build(show: bool) -> None:
    linked = link_articles()
    teams = [build_team(club_id, linked) for club_id in CLUBS]
    if show:
        report(teams)
    print(coverage(teams))
    errors = check(teams)
    if errors:
        sys.exit("not written:\n  " + "\n  ".join(errors))
    document = {
        "source": "ehfcl", "fetchedAt": FETCHED_AT, "notes": READ_ME,
        "urls": [f"{EHF}/men/{season}/clubs/" for season in SEASONS]
                + [f"{EHF}/umbraco/api/{route}" for route in ("clubdetailsapi/Players", "personapi/GetPersonDetails")]
                + [f"https://{lang}.wikipedia.org/w/api.php" for lang in LANGUAGES],
        "teams": teams,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    write(OUT, (json.dumps(document, ensure_ascii=False, indent=1) + "\n").encode("utf-8"))
    print(f"written: {OUT}")


def main() -> None:
    global OFFLINE
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--stage", choices=["all", "ehf", "wiki", "build"], default="all")
    parser.add_argument("--offline", action="store_true", help="use the cache only")
    parser.add_argument("--report", action="store_true", help="print the squads and the doubtful points")
    options = parser.parse_args()
    OFFLINE = options.offline
    try:
        if options.stage in ("all", "ehf"):
            download_ehf()
        if options.stage in ("all", "wiki"):
            download_wiki()
        if options.stage in ("all", "build"):
            build(options.report)
    except Missing as error:
        sys.exit(f"not in the cache or not reachable: {error}")


if __name__ == "__main__":
    main()
