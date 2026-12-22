#!/usr/bin/env bash
# Planning-CPM-regressietests — draait alle testbatterijen tegen de ECHTE Zustand-store +
# CPM-rekenmotor (headless, via esbuild-bundel). Geen testrunner-dependency nodig; gebruikt
# de esbuild die al met Vite meekomt.
#
#   bash tests/planning/run.sh            # alle batterijen
#   bash tests/planning/run.sh cases-relations.json   # één batterij
#   bash tests/planning/run.sh --shard=1/3            # deel 1 van 3 van de volledige run (CI)
#   bash tests/planning/run.sh --list-checks          # de inhoud van expected-checks.txt
#
# Bij een volledige run voert dit script de checks niet zelf uit: het loopt de regels hieronder af,
# zet elke check in een plan en geeft dat aan scripts/planning-pool.mjs, die alles parallel draait.
# De vorm per check blijft dus `if bundle_check …; then node … || STATUS=1; fi`. Zie "Het plan".
#
# Exit 0 = alles groen, exit 1 = minstens één afwijking.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
OUT="$DIR/.harness.mjs"

# Opties gaan vóór de argumentafhandeling hieronder weg: die kent alleen namen van batterijen.
SHARD=""
MANIFEST=""
LIST_ONLY=0
NAMES=()
for arg in "$@"; do
  case "$arg" in
    --shard=*) SHARD="${arg#--shard=}" ;;
    --manifest=*) MANIFEST="${arg#--manifest=}" ;;
    --list-checks) LIST_ONLY=1 ;;
    *) NAMES+=("$arg") ;;
  esac
done
set -- "${NAMES[@]}"
if [ "$#" -gt 0 ] && { [ -n "$SHARD" ] || [ -n "$MANIFEST" ] || [ "$LIST_ONLY" -eq 1 ]; }; then
  echo "XX  --shard, --manifest en --list-checks horen bij een volledige run, zonder namen erachter"
  exit 1
fi
# De lijst moet schoon op stdout staan; de tussenregels hieronder gaan dan naar stderr.
if [ "$LIST_ONLY" -eq 1 ]; then exec 3>&1 1>&2; fi

# STATUS staat bewust HIER al (en niet pas na de argumentafhandeling): `bundle_check`
# hieronder zet hem, en die wordt al aangeroepen vóór dat punt.
STATUS=0

# fontkit 3 (#1050) gebruikt `unicode-properties`, dat op Node zijn tabel naast zijn eigen bron leest
# (`readFileSync(new URL('./data.trie', import.meta.url))`). In een bundel wijst dat pad naar de map van de bundel.
# De browservariant van die ene interne import draagt dezelfde tabel in de code; de bundel neemt die. Het pad komt
# van de fontkit die de bundel echt gebruikt.
UNICODE_TRIE="$(node -e "
const { createRequire } = require('node:module'); const path = require('node:path');
const fontkit = createRequire(path.join(process.argv[1], 'x.js')).resolve('fontkit');
console.log(path.join(path.dirname(createRequire(fontkit).resolve('unicode-properties')), 'binaryTrie.browser.js'));
" "$DIR")"

# De ene definitie van de bundel: run.sh gebruikt hem hier, planning-pool.mjs krijgt hem via het plan.
source "$ROOT/scripts/lib/esbuild-args.sh"
ESBUILD_ARGS=(
  --alias:#binary-trie="$UNICODE_TRIE"
)
ops_esbuild_base_args "$ROOT"
ESBUILD_ARGS+=(--external:react-dom/server)
ops_esbuild_defines test
ESBUILD_ARGS+=(--inject:"$DIR/checkKit.ts")

# ── Het plan ─────────────────────────────────────────────────────────────────────────────────
# Tussen `node () { plan_node …` en `unset -f node` hieronder voert een checkregel niets uit: bundle_check
# onthoudt de bundel en `node` wordt een functie die de run in het plan zet, met de omgevingsvariabelen
# die de regel ervoor zet. Daarom hoeft een nieuwe of samengevoegde checkregel niets van het plan te weten.
PLAN_ACTIVE=0
PENDING_SRC=""
PENDING_OUT=""
PLAN_IDS=() PLAN_SRCS=() PLAN_OUTS=() PLAN_ENVS=() PLAN_ARGVS=()
declare -A PLAN_BASE_ENV=()
PLAN_SEP=$'\x1f'
PLAN_RESULT=""

plan_begin () {
  local name
  for name in $(compgen -e); do PLAN_BASE_ENV[$name]="${!name-}"; done
  PLAN_ACTIVE=1
}

# De variabelen die de aanroepende regel zelf zet, zoals `OPS_RELAX_PERF=0 node …`.
plan_env () {
  local name found=""
  for name in $(compgen -e); do
    if [ "$name" != "_" ] && [ "${PLAN_BASE_ENV[$name]-$PLAN_SEP}" != "${!name-}" ]; then
      found+="$name=${!name-}$PLAN_SEP"
    fi
  done
  PLAN_RESULT="${found%"$PLAN_SEP"}"
}

plan_argv () {
  local arg found=""
  for arg in "$@"; do found+="$arg$PLAN_SEP"; done
  PLAN_RESULT="${found%"$PLAN_SEP"}"
}

# Zet een check in het plan: <id> <bron> <bundel> <env> <argv...>
plan_add () {
  local id="$1" src="$2" out="$3" env="$4"
  shift 4
  plan_argv "$@"
  PLAN_IDS+=("$id") PLAN_SRCS+=("$src") PLAN_OUTS+=("$out") PLAN_ENVS+=("$env") PLAN_ARGVS+=("$PLAN_RESULT")
}

plan_node () {
  local name env slices k out
  if [ -z "$PENDING_OUT" ] || [ "${*: -1}" != "$PENDING_OUT" ]; then
    echo "XX  run.sh: node ${*: -1} hoort niet bij de laatste bundle_check (${PENDING_OUT:-geen})"
    STATUS=1
    return 0
  fi
  plan_env
  name="${PENDING_SRC##*/}" env="$PLAN_RESULT" slices="${CHECK_SLICES[${PENDING_SRC##*/}]:-1}"
  if [ "$slices" -eq 1 ]; then
    plan_add "$name" "$PENDING_SRC" "$PENDING_OUT" "$env" "$@"
  else
    for ((k = 1; k <= slices; k++)); do
      out="${PENDING_OUT%.mjs}-$k.mjs"
      plan_add "$name#$k/$slices" "$PENDING_SRC" "$out" "${env:+$env$PLAN_SEP}OPS_SLICE=$k/$slices" "${@:1:$#-1}" "$out"
    done
  fi
  PENDING_SRC="" PENDING_OUT=""
}

# Schrijf het plan weg en geef zijn pad terug. Een check in zone-checks.txt hoort in de tijdzone-matrix.
plan_write () {
  local file i id in_matrix
  local -A matrix=()
  file="$(mktemp)"
  while read -r id _; do
    case "$id" in ''|'#'*) ;; *) matrix[$id]=1 ;; esac
  done < "$DIR/zone-checks.txt"
  {
    printf 'esbuild'; printf '\t%s' "${ESBUILD_ARGS[@]}"; printf '\n'
    printf 'zones'; printf '\t%s' "${ZONES[@]}"; printf '\n'
    for i in "${!PLAN_IDS[@]}"; do
      in_matrix=0
      if [ -n "${PLAN_OUTS[$i]}" ] && [ -n "${matrix[${PLAN_IDS[$i]%%#*}]:-}" ]; then in_matrix=1; fi
      printf 'check\t%s\t%s\t%s\t%s\t%s\t%s\n' "${PLAN_IDS[$i]}" "${PLAN_SRCS[$i]}" "${PLAN_OUTS[$i]}" \
        "$in_matrix" "${PLAN_ENVS[$i]}" "${PLAN_ARGVS[$i]}"
    done
  } > "$file"
  printf '%s' "$file"
}

# Bundel één check-script met esbuild.
#
# Twee dingen die hier bewust anders zijn dan voorheen (bevinding K9b):
#  1. Alleen STDOUT wordt onderdrukt — dat is enkel esbuilds groottemelding. STDERR NIET:
#     een compilefout moet zichtbaar zijn. Voorheen ging er `2>&1` overheen, waardoor een
#     syntaxfout in één check-script een run opleverde met exitcode 1 en NUL regels uitvoer.
#     In CI (deze suite is sinds kort een blokkerende poort in release.yml en ci.yml) was
#     dat een rode job met een lege log: je zag niet eens wélke check stuk was.
#  2. Mislukt het bundelen, dan breekt de suite NIET af maar loopt hij door met STATUS=1.
#     Onder `set -e` sneuvelde voorheen alles ná de kapotte check — inclusief de resterende
#     batterijen en alle 431 cases — zodat één fout de rest van het beeld verborg.
#
# Aanroepen als:  if bundle_check "$DIR/check-x.ts" "$XCHECK"; then node "$XCHECK" || STATUS=1; fi
# De `if`-vorm is nodig: een functie die 1 teruggeeft binnen een `if`-conditie triggert `set -e` niet.
bundle_check () {
  local src="$1" out="$2" ifc_comparison=false
  if [ "$PLAN_ACTIVE" -eq 1 ]; then
    if [ -n "$PENDING_OUT" ]; then
      echo "XX  run.sh: geen node-regel na de bundle_check van $(basename "$PENDING_SRC")"
      STATUS=1
    fi
    PENDING_SRC="$src" PENDING_OUT="$out"
    return 0
  fi
  # --log-level=error: esbuild schrijft zijn groottemelding naar STDERR (niet stdout), dus die
  # lekte mee zodra we stderr doorlieten. Dit dempt de samenvatting maar laat fouten staan.
  if grep -Fxq -- "${src##*/}" "$DIR/ifc-comparison-checks.txt"; then ifc_comparison=true; fi
  if ! "$ROOT/node_modules/.bin/esbuild" "$src" "${ESBUILD_ARGS[@]}" "--define:__OPS_IFC_MERGE_COMPARISON__=$ifc_comparison" --outfile="$out" >/dev/null; then
    echo "XX  bundelen mislukt: $(basename "$src") — zie de esbuild-fout hierboven"
    STATUS=1
    return 1
  fi
  return 0
}

# De hoofd-harness draagt alle CPM-cases. Mislukt dit bundelen, dan kunnen de cases niet
# draaien; de checks hieronder wél, dus we breken niet af maar slaan alleen de case-run over.
HARNESS_OK=1
if [ "$LIST_ONLY" -eq 0 ]; then
  bundle_check "$DIR/harness.ts" "$OUT" || HARNESS_OK=0
fi

# ── Batterij-inventaris (bevinding K10b) ───────────────────────────────────────────────────────
# De casus-bestanden worden geglobd. Een batterij die bij een rebase/merge/verkeerde `git checkout`
# verdwijnt, verdwijnt daarmee STIL: de run blijft groen, alleen met een lager totaal — en niemand
# kent het totaal uit zijn hoofd. Daarom een EXPLICIETE lijst, in beide richtingen gecontroleerd:
# een ontbrekend bestand is rood, en een nieuw bestand dat hier niet staat óók (anders loopt de
# lijst stil achter en bewaakt hij niets meer). Nieuwe batterij ⇒ naam hieronder bijzetten.
EXPECTED_BATTERIES=(
  advanced-cpm boundary calendar constraints driving edge float
  hours hours-blokgrenzen hours-relations kalenders lag-advanced milestone-kinds milestones move-project
  msp-pariteit progress relations resource-leveling resource-load
)

# JSON-meetlatdata met de verplichte `cases-*.json`-naam, maar NIET het CPM-harnessschema. Elk
# bestand hier heeft een eigen check-script verderop; zonder deze expliciete grens zou de glob het
# als een gewone batterij proberen te valideren en uitvoeren.
is_auxiliary_case_data () {
  [ "$(basename "$1")" = "cases-p6-verified.json" ]
}

check_batteries () {
  local f base b missing=() unexpected=()
  local -A want=() have=()
  for b in "${EXPECTED_BATTERIES[@]}"; do want[$b]=1; done
  for f in "$DIR"/cases-*.json; do
    if is_auxiliary_case_data "$f"; then continue; fi
    base="$(basename "$f")"; base="${base#cases-}"; base="${base%.json}"
    have[$base]=1
    if [ -z "${want[$base]:-}" ]; then unexpected+=("$base"); fi
  done
  for b in "${EXPECTED_BATTERIES[@]}"; do
    if [ -z "${have[$b]:-}" ]; then missing+=("$b"); fi
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "XX  batterij-inventaris: ONTBREEKT ${#missing[@]} bestand(en): ${missing[*]}"
    echo "    (verwacht tests/planning/cases-<naam>.json — verdwenen bij een rebase/checkout?)"
    STATUS=1
  fi
  if [ "${#unexpected[@]}" -gt 0 ]; then
    echo "XX  batterij-inventaris: ${#unexpected[@]} batterij(en) niet in EXPECTED_BATTERIES: ${unexpected[*]}"
    echo "    (nieuwe batterij? zet de naam bij in EXPECTED_BATTERIES bovenin dit script)"
    STATUS=1
  fi
  if [ "${#missing[@]}" -eq 0 ] && [ "${#unexpected[@]}" -eq 0 ]; then
    echo "OK  batterij-inventaris: ${#EXPECTED_BATTERIES[@]}/${#EXPECTED_BATTERIES[@]} casusbestanden aanwezig"
  fi
}
check_batteries

# ── Check-scriptinventaris ──────────────────────────────────────────────────────────────────
# Een nieuwe `check-*.ts` draait vanzelf mee: je hoeft hem NIET in dit script te bedraden. Elke
# `check-*.ts` die door geen enkele `if bundle_check "$DIR/check-..."`-regel wordt aangeroepen en
# niet op CHECK_SCRIPT_ALLOWLIST staat, bundelt en draait de volledige run automatisch (zie
# "Automatisch meegenomen checks" onderaan het volledige-run-blok).
# Een eigen `bundle_check`-regel is alleen nog nodig voor een check die iets bijzonders vraagt:
# een omgevingsvariabele of een vaste plek in de volgorde.
#
# Voorheen was bedraden verplicht en faalde deze inventaris rood op een onbedrade check (nadat
# `check-tauri-refresh-evidence.ts` stil wees was geraakt: hij bestond, typechecte mee, maar draaide
# nergens). Automatisch meenemen dicht datzelfde gat zonder dat elke nieuwe test dit script raakt.
# CHECK_SCRIPT_ALLOWLIST is daarmee de lijst van checks die bewust NIET meedraaien — een
# handmatige of bewust rode check, met een regel die uitlegt waarom.
CHECK_SCRIPT_ALLOWLIST=(
)

# Een check die op CI langer dan zo'n 100 s duurt, draait in delen naast elkaar: deel k van n krijgt OPS_SLICE=k/n en
# draait elke n-de toets (`inSlice()` uit checkKit.ts). Een gerichte run draait de hele check in één proces.
declare -A CHECK_SLICES=(
  [check-ifc-foreign-opgeslagen-datums.ts]=4
  [check-ifc-foreign-strikt.ts]=3
  [check-ifc-foreign-eigen-toets.ts]=2
  [check-ifc-document-save.ts]=2
  [check-ifc-foreign-regel-c.ts]=2
  [check-ifc-foreign-werk.ts]=2
  [check-ifc-foreign-preserve.ts]=2
  [check-ifc-foreign-verwijderen.ts]=2
)
for name in "${!CHECK_SLICES[@]}"; do
  if [ ! -f "$DIR/$name" ]; then
    echo "XX  CHECK_SLICES noemt $name, maar dat bestand bestaat niet"
    STATUS=1
  fi
done

AUTO_CHECK_SCRIPTS=()
check_check_scripts () {
  local f base allow
  local -A wired=() allowed=()
  for base in $(grep -E '^[[:space:]]*if bundle_check "\$DIR/check-' "${BASH_SOURCE[0]}" \
      | grep -oE 'check-[A-Za-z0-9_-]+\.ts' | sort -u || true); do
    wired[$base]=1
  done
  for allow in "${CHECK_SCRIPT_ALLOWLIST[@]:-}"; do
    [ -n "$allow" ] && allowed[$allow]=1
  done
  for f in "$DIR"/check-*.ts; do
    base="$(basename "$f")"
    if [ -z "${wired[$base]:-}" ] && [ -z "${allowed[$base]:-}" ]; then
      AUTO_CHECK_SCRIPTS+=("$base")
    fi
  done
  if [ "${#AUTO_CHECK_SCRIPTS[@]}" -gt 0 ]; then
    echo "OK  check-scriptinventaris: ${#AUTO_CHECK_SCRIPTS[@]} check(s) zonder eigen regel draaien automatisch mee: ${AUTO_CHECK_SCRIPTS[*]}"
  else
    echo "OK  check-scriptinventaris: alle check-*.ts-bestanden hebben een eigen regel of staan op de allowlist"
  fi
}
check_check_scripts

# ── Argumentafhandeling (gerichte run) ─────────────────────────────────────────────────────
# Twee argumentvormen, door elkaar toegestaan: `cases-<naam>.json` (één CPM-batterij, gaat naar
# de harness zoals voorheen) en `check-<naam>.ts` (één losse check-batterij — voorheen alleen via
# een volledige run bereikbaar). Onbekende namen worden verzameld en maken de run rood, maar
# blokkeren de rest niet: zelfde STATUS-accumulatie-filosofie als `bundle_check` hierboven — je
# ziet zo in één keer het hele beeld i.p.v. bij de eerste typefout af te breken.
# Beide vormen worden gededupliceerd: hetzelfde argument twee keer meegeven bundelt/draait het
# niet twee keer, en telt bij de "GERICHTE RUN"-samenvatting onderaan ook maar één keer mee als
# "wél gedraaid" (voorheen liet `check-x.ts check-x.ts` de skip-teller er één te veel uitzien).
CHECK_NAMES=()
if [ "$#" -gt 0 ]; then
  CASE_FILES=()
  UNKNOWN_ARGS=()
  declare -A SEEN_CASE_FILES=() SEEN_CHECK_NAMES=()
  for f in "$@"; do
    case "$f" in
      cases-*.json)
        if [ ! -f "$DIR/$f" ]; then
          UNKNOWN_ARGS+=("$f")
        elif [ -z "${SEEN_CASE_FILES[$f]:-}" ]; then
          CASE_FILES+=("$DIR/$f")
          SEEN_CASE_FILES[$f]=1
        fi
        ;;
      check-*.ts)
        if [ ! -f "$DIR/$f" ]; then
          UNKNOWN_ARGS+=("$f")
        elif [ -z "${SEEN_CHECK_NAMES[$f]:-}" ]; then
          CHECK_NAMES+=("$f")
          SEEN_CHECK_NAMES[$f]=1
        fi
        ;;
      *)
        UNKNOWN_ARGS+=("$f")
        ;;
    esac
  done
  for u in "${UNKNOWN_ARGS[@]}"; do
    echo "XX  onbekend argument: $u (verwacht cases-<naam>.json of check-<naam>.ts, bestaand in $DIR)"
    STATUS=1
  done
  FILES=("${CASE_FILES[@]}")
  RUN_HOLIDAYS=0
else
  FILES=()
  for f in "$DIR"/cases-*.json; do
    if ! is_auxiliary_case_data "$f"; then FILES+=("$f"); fi
  done
  RUN_HOLIDAYS=1   # volledige run: ook de holiday-generator-checks (fase 2.8a, §10.2)
fi

# Vanaf hier tot `unset -f node` komen de checks van de volledige run in het plan (zie "Het plan").
if [ "$RUN_HOLIDAYS" -eq 1 ]; then
  node () { plan_node "$@"; }
  plan_begin
fi

# Holiday-generator-checks (feestdagen-engine, los van de CPM-cases).
if [ "$RUN_HOLIDAYS" -eq 1 ]; then
  CHECK="$DIR/.holidays-check.mjs"
  if bundle_check "$DIR/check-holidays.ts" "$CHECK"; then node "$CHECK" || STATUS=1; fi

  # Web-opslaan-terugval: kiest de web-backend de download-route zodra de omgeving schrijven via
  # de File System Access API weigert? De embedded webview van de Claude-app heeft de complete API
  # maar geeft picker-handles nooit een readwrite-grant, dus feature-detectie kiest daar een route
  # die bij gebruik `NotAllowedError` gooit. Bewaakt óók de tegenkant: annuleren blijft geen fout
  # en een echte schrijffout (schijf vol) wordt niet stil in een download omgezet.
  WSFCHECK="$DIR/.web-save-fallback.mjs"
  if bundle_check "$DIR/check-web-save-fallback.ts" "$WSFCHECK"; then node "$WSFCHECK" || STATUS=1; fi

  # "Je bent net geüpdatet"-vergelijklogica (releaseInfo.ts — pure functies, los van de CPM-cases).
  JUCHECK="$DIR/.just-updated-check.mjs"
  if bundle_check "$DIR/check-just-updated.ts" "$JUCHECK"; then node "$JUCHECK" || STATUS=1; fi

  # Tabelrapporten (discussie #31): look-ahead, kritiek, voortgang, gezondheid, resources, WBS —
  # de pure engine in src/engine/reports/ tegen een via de echte store opgebouwd project.
  RPCHECK="$DIR/.reports-check.mjs"
  # Onbekende Intl-taalcodes vallen zonder onze guard terug op de systeemtaal. Onder Engels
  # blijft die fout onzichtbaar (#432); het uitvoerplan bewaart deze taal ook in de andere zones.
  if bundle_check "$DIR/check-reports.ts" "$RPCHECK"; then LC_ALL=nl_NL.UTF-8 LANG=nl_NL.UTF-8 node "$RPCHECK" || STATUS=1; fi

  # CalendarEngine uur-modus-checks (fase 2.8b golf 1, §4/§9 — engine-primitieven, los van de CPM-cases).
  CHCHECK="$DIR/.calendar-hours-check.mjs"
  if bundle_check "$DIR/check-calendar-hours.ts" "$CHCHECK"; then node "$CHCHECK" || STATUS=1; fi

  # Spiegel-invariant van de kalender- en duur-primitieven (diagnose laag 1, deeldossier "spiegel"):
  # add/subtract zijn elkaars exacte inverse over een aaneengesloten niet-werkblok van tien dagen, ook
  # op solverniveau — en de ENIGE asymmetrie (`subtractP6XerProjectedWorkMinutes`) blijft brongebonden.
  MIRRORCHECK="$DIR/.calendar-mirror-check.mjs"
  if bundle_check "$DIR/check-calendar-mirror.ts" "$MIRRORCHECK"; then node "$MIRRORCHECK" || STATUS=1; fi

  # Adapter-uur-precisie-checks (fase 2.8b golf 4, §7 — IFC/P6/MSPDI uur-round-trip + dag-discriminator).
  ADCHECK="$DIR/.adapters-hours-check.mjs"
  if bundle_check "$DIR/check-adapters-hours.ts" "$ADCHECK"; then node "$ADCHECK" || STATUS=1; fi

  # Lag-notatie + ploeg-preset-checks (gebruikstest-bevindingen F1/F2, 2026-08-15): uren-syntax in
  # parseLagInput/formatLagShort (round-trip + afgewezen invoer), updateSequence die lagMinutes nu
  # via de ECHTE store-actie zet/wist (voorheen alleen via een rauwe setState), en de "3 ploegen"-
  # preset (bandenstructuur, middernacht-wrap, CALENDAR_PRESETS-aanwezigheid).
  LFCHECK="$DIR/.lag-format-check.mjs"
  if bundle_check "$DIR/check-lag-format.ts" "$LFCHECK"; then node "$LFCHECK" || STATUS=1; fi

  # MPP-import (fase 3.8 e1): CFB/OLE2 + MPP14-lezer tegen het lokale corpus (echte bedrijfs-
  # bestanden, NIET in de repo). Zonder corpus (CI) slaat de check netjes over met een OK-regel.
  MPPCHECK="$DIR/.mpp-import.mjs"
  if bundle_check "$DIR/check-mpp-import.ts" "$MPPCHECK"; then node "$MPPCHECK" || STATUS=1; fi

  # MPP-kalenders (fase 3.8 e1, T6 — T6-kwaliteitsreview M7): gesplitst uit check-mpp-import.ts.
  # TBkndCal-lezer (mppCalendars.ts) — synthetische end-to-end/hostile-fixtures + corpus-/crawl-
  # secties (OPS_MPP_CORPUS/OPS_MPP_CRAWL, zelfde nette-skip-conventie als hierboven).
  MPPCALCHECK="$DIR/.mpp-calendars.mjs"
  if bundle_check "$DIR/check-mpp-calendars.ts" "$MPPCALCHECK"; then node "$MPPCALCHECK" || STATUS=1; fi

  # MPP-relaties/resources/assignments (fase 3.8 e1, T7): TBkndCons/TBkndRsc/TBkndAssn-lezers
  # (mppReader.ts's readRelations/readResources/readAssignments) — synthetische end-to-end/hostile-
  # fixtures + corpus-/crawl-secties (OPS_MPP_CORPUS/OPS_MPP_CRAWL, zelfde nette-skip-conventie).
  MPPRELCHECK="$DIR/.mpp-relations.mjs"
  if bundle_check "$DIR/check-mpp-relations.ts" "$MPPRELCHECK"; then node "$MPPRELCHECK" || STATUS=1; fi

  # T8-rooktest: 870d339f60603f71 (hash-only, §8) end-to-end (readMPP -> leaf-only CPMSolver,
  # exact het runCPM-pad) — bevat relaties op WBS-samenvattingstaken (in MS Project legaal) die
  # vóór de fix de forward pass lieten crashen. Zelfde nette-skip-conventie zonder corpus.
  MPPSUMCHECK="$DIR/.mpp-summary-relations.mjs"
  if bundle_check "$DIR/check-mpp-summary-relations.ts" "$MPPSUMCHECK"; then node "$MPPSUMCHECK" || STATUS=1; fi

  # MPP-datumgetrouwheid (fase 3.8, etappe "MSP-pariteit", plandocument T1 — baan M, het gedeelde
  # meetscript §5): `readMPP` + `solveProject` (de ECHTE runCPM-keten) tegen de ONAFHANKELIJKE
  # TBkndTask-grondwaarheid (mppGroundTruth.ts) — per-bestand-per-veld-pins tegen
  # mpp-fidelity-baseline.json (SHA-256-sleutels, geen bestandsnamen), plus een pad-pariteitscase
  # tegen de echte store. Corpus/crawl-afwezig ⇒ nette OK-skip, zelfde conventie als hierboven.
  MPPFIDCHECK="$DIR/.mpp-fidelity.mjs"
  if bundle_check "$DIR/check-mpp-fidelity.ts" "$MPPFIDCHECK"; then node "$MPPFIDCHECK" || STATUS=1; fi

  # T5 (laag 3, §3.8): diezelfde bak-4-vastlegging moet een IFC-OPSLAG, een HEROPENING en het
  # CRASHHERSTEL overleven — in én buiten de modus, per project bij een meerprojectenbestand, en
  # zonder dat een gemuteerde P6-uitvoercel de solve verplaatst. Draait de echte keten
  # (writeIFC -> readIFCWithXerReconstruction -> recoveryStore -> restoreDocuments) op een
  # corpusloze fixture; de corpuspins voor `p6diff-baseline.xer`/`rehab-2.xer` alleen met
  # OPS_XER_CORPUS (nette OK-skip zonder corpus, zelfde conventie als hierboven).
  XERRECORDEDROUNDTRIPCHECK="$DIR/.xer-recorded-roundtrip.mjs"
  if bundle_check "$DIR/check-xer-recorded-roundtrip.ts" "$XERRECORDEDROUNDTRIPCHECK"; then
    node "$XERRECORDEDROUNDTRIPCHECK" || STATUS=1
  fi

  # #804 fase 1b: hoe vaak de merge-writer weigert (bijsturing 1, punt 2): ruim 1200 merges met herlezen, ongeveer een
  # minuut. Een meting, geen tijdzonetest: één keer, buiten de matrix, met een vaste tijdzone.
  IFCFOREIGNTELLING="$DIR/.ifc-foreign-merge-telling.mjs"
  if bundle_check "$DIR/check-ifc-foreign-merge-telling.ts" "$IFCFOREIGNTELLING"; then
    TZ=Europe/Amsterdam node "$IFCFOREIGNTELLING" || STATUS=1
  fi

  IFCFOREIGNWERK="$DIR/.ifc-foreign-werk.mjs"
  if bundle_check "$DIR/check-ifc-foreign-werk.ts" "$IFCFOREIGNWERK"; then
    TZ=Europe/Amsterdam node "$IFCFOREIGNWERK" || STATUS=1
  fi

  IFCFOREIGNHISTORIEMATRIX="$DIR/.ifc-foreign-historie-matrix.mjs"
  if bundle_check "$DIR/check-ifc-foreign-historie-matrix.ts" "$IFCFOREIGNHISTORIEMATRIX"; then
    TZ=Europe/Amsterdam node "$IFCFOREIGNHISTORIEMATRIX" || STATUS=1
  fi

  IFCFOREIGNGROOT="$DIR/.ifc-foreign-groot.mjs"
  if bundle_check "$DIR/check-ifc-foreign-groot.ts" "$IFCFOREIGNGROOT"; then
    TZ=Europe/Amsterdam node "$IFCFOREIGNGROOT" || STATUS=1
  fi

  IFCFOREIGNTELLINGVERSCHIL="$DIR/.ifc-foreign-telling-verschil.mjs"
  if bundle_check "$DIR/check-ifc-foreign-telling-verschil.ts" "$IFCFOREIGNTELLINGVERSCHIL"; then
    TZ=Europe/Amsterdam node "$IFCFOREIGNTELLINGVERSCHIL" || STATUS=1
  fi

  IFCFOREIGNRESOURCESEMITTERCHECK="$DIR/.ifc-foreign-resources-emitter.mjs"
  if bundle_check "$DIR/check-ifc-foreign-resources-emitter.ts" "$IFCFOREIGNRESOURCESEMITTERCHECK"; then
    node "$IFCFOREIGNRESOURCESEMITTERCHECK" || STATUS=1
  fi

  XERTABLESCHECK="$DIR/.xer-tables.mjs"
  if bundle_check "$DIR/check-xer-tables.ts" "$XERTABLESCHECK"; then node "$XERTABLESCHECK" || STATUS=1; fi

  # X3-kalenderdecoder: snelle grammatica-/semantiek-/TZ-fixtures, CALENDAR-hiërarchie,
  # uren-per-periode, P6XML-pariteit en de XER-eigen uurmodusregel.
  XERCALENDARCHECK="$DIR/.xer-calendar-data.mjs"
  if bundle_check "$DIR/check-xer-calendar-data.ts" "$XERCALENDARCHECK"; then node "$XERCALENDARCHECK" || STATUS=1; fi

  # X4a-project/taakmapping: corpusloze PROJECT/PROJWBS/TASK/TASKPRED-fixtures, enumterugval,
  # constraints, WBS-samenvattingen en externe-relatie-isolatie.
  XERREADERCHECK="$DIR/.xer-reader.mjs"
  if bundle_check "$DIR/check-xer-reader.ts" "$XERREADERCHECK"; then node "$XERREADERCHECK" || STATUS=1; fi

  # PROJECT-statusdatum: last_recalc_date blijft de exclusieve bestaande route; uitsluitend een
  # data_date-only-%F-dialect mag de fail-closed fallback openen.
  XERPROJECTDATACHECK="$DIR/.xer-project-data-date.mjs"
  if bundle_check "$DIR/check-xer-project-data-date.ts" "$XERPROJECTDATACHECK"; then node "$XERPROJECTDATACHECK" || STATUS=1; fi

  # X7: P6-actuals/voortgang, suspend/resume-firewall en projectspecifiek verwacht einde.
  XERPROGRESSCHECK="$DIR/.xer-progress.mjs"
  if bundle_check "$DIR/check-xer-progress.ts" "$XERPROGRESSCHECK"; then node "$XERPROGRESSCHECK" || STATUS=1; fi

  # Diagnose laag 1, klasse (i) (X-O7): een voltooide XER-activiteit staat via
  # p6CompletedLateFromRemainingWindow ook aan de late zijde op nul restduur op de statusdatum
  # (LF = prevWorkInstant(LS), lag vervalt tussen twee voltooide activiteiten); vlag uit blijft
  # byte-identiek aan de rauwe actual-pin.
  XERCOMPLETEDLATECHECK="$DIR/.xer-completed-late.mjs"
  if bundle_check "$DIR/check-xer-completed-late.ts" "$XERCOMPLETEDLATECHECK"; then node "$XERCOMPLETEDLATECHECK" || STATUS=1; fi

  # Rekenprofielen baan B: de vijf groep-B-conventies (B1–B5) zijn eigen vlaggen; per vlag een
  # aan/uit-fixture, en `p6Source` wordt nergens in de motor meer gelezen.
  CONVENTIONSP6FLAGSCHECK="$DIR/.conventions-p6-flags.mjs"
  if bundle_check "$DIR/check-conventions-p6-flags.ts" "$CONVENTIONSP6FLAGSCHECK"; then node "$CONVENTIONSP6FLAGSCHECK" || STATUS=1; fi

  # X7 reviewfix 2: suspend/resume/expected-finish kunnen zélf de XER-uurmodus activeren.
  XERX7HOURMODECHECK="$DIR/.xer-x7-hour-mode.mjs"
  if bundle_check "$DIR/check-xer-x7-hour-mode.ts" "$XERX7HOURMODECHECK"; then node "$XERX7HOURMODECHECK" || STATUS=1; fi

  # X4b-multi-projectkern: documentselectie, aanwezige P6-baselines, volledige terugval bij
  # zelfverwijzing/cycli, solverloze cross-projectlinks en geïsoleerde documentpayloads. De twee
  # openbare acceptatiepins draaien uitsluitend wanneer OPS_XER_CORPUS beschikbaar is.
  XERMULTIPROJECTCHECK="$DIR/.xer-multi-project.mjs"
  if bundle_check "$DIR/check-xer-multi-project.ts" "$XERMULTIPROJECTCHECK"; then node "$XERMULTIPROJECTCHECK" || STATUS=1; fi

  # X4b-wiring: de echte registry→fileSlice→documentroute opent één XER-bestand als losse,
  # geïsoleerde documenten met clean save-/recoverytoestand en een deterministische actieve tab.
  XEROPENWIRINGCHECK="$DIR/.xer-open-wiring.mjs"
  if bundle_check "$DIR/check-xer-open-wiring.ts" "$XEROPENWIRINGCHECK"; then node "$XEROPENWIRINGCHECK" || STATUS=1; fi

  # X5 SCHEDOPTIONS: pure mapping/defaults plus brongebonden solvervlaggen; de end-to-end-wiring
  # bouwt voort op X4b's per-projectdocumenten zonder diens open-fan-out te omzeilen.
  XERSCHEDOPTIONSCHECK="$DIR/.xer-schedule-options.mjs"
  if bundle_check "$DIR/check-xer-schedule-options.ts" "$XERSCHEDOPTIONSCHECK"; then node "$XERSCHEDOPTIONSCHECK" || STATUS=1; fi

  XEREXPORTLOSSCHECK="$DIR/.xer-export-loss.mjs"
  if bundle_check "$DIR/check-xer-export-loss.ts" "$XEREXPORTLOSSCHECK"; then node "$XEREXPORTLOSSCHECK" || STATUS=1; fi

  # X4a oorspronkelijke bytes: CP1252 + beide UTF-16-BOM-vormen door web, Tauri, recents en de
  # dev-bridge; de MCP-route heeft dezelfde drie fixtures in tests/mcp/cases-doc-file.ts.
  XERBYTEPATHCHECK="$DIR/.xer-byte-paths.mjs"
  if bundle_check "$DIR/check-xer-byte-paths.ts" "$XERBYTEPATHCHECK"; then node "$XERBYTEPATHCHECK" || STATUS=1; fi

  IFCXERARCHIVECHECK="$DIR/.ifc-xer-archive-container.mjs"
  if bundle_check "$DIR/check-ifc-xer-archive-container.ts" "$IFCXERARCHIVECHECK"; then node "$IFCXERARCHIVECHECK" || STATUS=1; fi

  # Eigenaarsbesluit 2026-09-24 ("openen met melding"): een onbruikbaar XER-bronarchief gijzelt het
  # project niet meer. Echt beschadigde fixture door productie-ingang, store, melding, documentwissel,
  # opslaan en crashherstel.
  XERARCHIVEFALLBACKCHECK="$DIR/.xer-archive-fallback.mjs"
  if bundle_check "$DIR/check-xer-archive-fallback.ts" "$XERARCHIVEFALLBACKCHECK"; then node "$XERARCHIVEFALLBACKCHECK" || STATUS=1; fi

  # P0: corpusloze, onafhankelijke bronretentiepoort over import, edit/CPM, undo/redo,
  # documentwissel/-kopie, recovery en IFC. De STEP-envelope wordt zonder product-reader gecheckt.
  XERSOURCERETENTIONCHECK="$DIR/.xer-source-retention.mjs"
  if bundle_check "$DIR/check-xer-source-retention.ts" "$XERSOURCERETENTIONCHECK"; then node "$XERSOURCERETENTIONCHECK" || STATUS=1; fi

  # X9-compactopslag: schema-2 bewaart alleen de gehashte bronbytes; diagnostics/readmodel
  # worden bij lezen opnieuw uit die zelfstandige bron afgeleid. Schema-1 blijft invoerbaar.
  XERARCHIVECOMPACTCHECK="$DIR/.xer-archive-compact.mjs"
  if bundle_check "$DIR/check-xer-archive-compact.ts" "$XERARCHIVECOMPACTCHECK"; then node "$XERARCHIVECOMPACTCHECK" || STATUS=1; fi

  # X6: RSRC/RSRCRATE/TASKRSRC, immutable retained bronrijen en het X4b-aliasingcontract.
  # De check is datumvrij en draait daarom slechts eenmaal buiten de tijdzonematrix.
  XERRESOURCESCHECK="$DIR/.xer-resources.mjs"
  if bundle_check "$DIR/check-xer-resources.ts" "$XERRESOURCESCHECK"; then
    node "$XERRESOURCESCHECK" || STATUS=1
  fi

  # Uren per dag van blokkenkalenders door IFC opslaan en heropenen, op vier echte XER's (met
  # OPS_XER_CORPUS; zonder corpus een groene skip). Eén keer, niet in de tijdzonematrix.
  IFCURENPERDAGCORPUSCHECK="$DIR/.ifc-urenperdag-corpus.mjs"
  if bundle_check "$DIR/check-ifc-urenperdag-corpus.ts" "$IFCURENPERDAGCORPUSCHECK"; then
    node "$IFCURENPERDAGCORPUSCHECK" || STATUS=1
  fi

  # Projectstart en -einde met tijd door IFC opslaan en heropenen, op vier echte XER's (met
  # OPS_XER_CORPUS; zonder corpus een groene skip). Eén keer, niet in de tijdzonematrix.
  IFCPROJECTDATUMCORPUSCHECK="$DIR/.ifc-projectdatum-corpus.mjs"
  if bundle_check "$DIR/check-ifc-projectdatum-corpus.ts" "$IFCPROJECTDATUMCORPUSCHECK"; then
    node "$IFCPROJECTDATUMCORPUSCHECK" || STATUS=1
  fi

  # X2-corpuspoort: alle kedular-parserfixtures en publieke p6xer-robuustheidsgevallen zijn op
  # concrete rapportinhoud of typed foutcode gepind. Zonder corpus een expliciete groene skip.
  XERCORPUSCHECK="$DIR/.xer-corpus.mjs"
  if bundle_check "$DIR/check-xer-corpus.ts" "$XERCORPUSCHECK"; then node "$XERCORPUSCHECK" || STATUS=1; fi

  # Dezelfde dertien casussen, nu ECHT door lezer + solver (review-bevinding 7): de invoerzijde is
  # corpusloos getranscribeerd, de uitkomst wordt cel voor cel tegen de P6-23.12-opname gelegd.
  # Met OPS_P6_COMPARISON of OPS_XER_CORPUS wordt de transcriptie zelf tegen de bron gecontroleerd.
  P6VERIFIEDENGINECHECK="$DIR/.p6-verified-cases-engine.mjs"
  if bundle_check "$DIR/check-p6-verified-cases-engine.ts" "$P6VERIFIEDENGINECHECK"; then node "$P6VERIFIEDENGINECHECK" || STATUS=1; fi

  # Opslagdoel-guard voor binaire bronformaten (fase 3.8 e1, T8-stap 5a): `fileSlice.openFile`
  # via de echte `<input type=file>`-terugval — .mpp krijgt GEEN opslagdoel, .ifc (contrast) wel.
  # Corpusdeel volgt dezelfde skip-OK-conventie als hierboven.
  MPPGUARDCHECK="$DIR/.mpp-open-guard.mjs"
  if bundle_check "$DIR/check-mpp-open-guard.ts" "$MPPGUARDCHECK"; then node "$MPPGUARDCHECK" || STATUS=1; fi

  # MSPDI-baseline-export-regressie: `fileSlice.exportAs('mspdi')` gaf `writeMSPDI` maar zeven van
  # de negen argumenten mee, waardoor `baselines`/`activeBaselineId` op hun defaults ([]/null)
  # vielen en de baseline stil uit de MS-Project-export verdween (de reader leest hem wél).
  # Draait de ECHTE store-exportactie (niet writeMSPDI direct) en leest het resultaat terug.
  MBCHECK="$DIR/.mspdi-baseline-export.mjs"
  if bundle_check "$DIR/check-mspdi-baseline-export.ts" "$MBCHECK"; then node "$MBCHECK" || STATUS=1; fi
  # Issue #159: MSPDI-/CSV-export van de WBS-hiërarchie (OutlineLevel + documentvolgorde uit de echte
  # ouderketen i.p.v. uit de wbsCode-tekst), samenvatting nooit als mijlpaal, dagduur in uren van de
  # TAAK-kalender (symmetrisch met de lezer), en de lezers die de boom uit het niveau herbouwen.
  MHCHECK="$DIR/.mspdi-hierarchy-export.mjs"
  if bundle_check "$DIR/check-mspdi-hierarchy-export.ts" "$MHCHECK"; then node "$MHCHECK" || STATUS=1; fi
  # Issue #159, vervolg (PR-2): dezelfde bugklasse in de andere adapters — P6 restduur op de
  # taakkalender, P6-lezer in boomvolgorde + SequenceNumber (schrijven én lezen), IFC-lezer PT{n}H
  # met kalender-hpd i.p.v. vaste /8 (duur, speling, actuals); het native IFC normaliseert
  # isMilestone bewust NIET.
  AHCHECK="$DIR/.adapters-hierarchy-rest.mjs"
  if bundle_check "$DIR/check-adapters-hierarchy-rest.ts" "$AHCHECK"; then node "$AHCHECK" || STATUS=1; fi
  # Import/export-audit 2026-09 (bevindingen 3/4/7/8): XML-formaatherkenning op root-element i.p.v.
  # vrije tekst ("Primavera"), elapsed-uur-lag in MSPDI (writer + lezer), soort mijlpaal via een
  # OPS-ExtendedAttribute in MSPDI, en P6-datumprecisie volgens de kalender i.p.v. de duureenheid.
  XACHECK="$DIR/.xml-adapter-fidelity.mjs"
  if bundle_check "$DIR/check-xml-adapter-fidelity.ts" "$XACHECK"; then node "$XACHECK" || STATUS=1; fi
  # Contour-engine (2026-09): engine-kern, lastlezer-integratie, herschaling bij bewerken en de
  # native MSPDI-/P6-/IFC-round-trip van contouren en 21-punts-curves.
  CECHECK="$DIR/.check-contour-engine.mjs"
  if bundle_check "$DIR/check-contour-engine.ts" "$CECHECK"; then node "$CECHECK" || STATUS=1; fi
  # Taaktypes-etappe, bouwstap 3 (ontwerp 2026-09-04 §9/§10): de pure werkdriehoek + de meetlat.
  WTCHECK="$DIR/.check-work-triangle.mjs"
  if bundle_check "$DIR/check-work-triangle.ts" "$WTCHECK"; then node "$WTCHECK" || STATUS=1; fi
  # Taaktypes-etappe, bouwstap 2: werkregel-/werkveldvertaling (MSPDI, P6 XML, XER) beide kanten.
  WRMCHECK="$DIR/.check-work-rule-mapping.mjs"
  if bundle_check "$DIR/check-work-rule-mapping.ts" "$WRMCHECK"; then node "$WRMCHECK" || STATUS=1; fi

  WRSCHECK="$DIR/.check-work-rule-store.mjs"
  if bundle_check "$DIR/check-work-rule-store.ts" "$WRSCHECK"; then node "$WRSCHECK" || STATUS=1; fi
  # H6 (eigenaarsbesluit 2026-09-26): de bibliotheekverversing van een kalender volgt de werkregel op
  # elke route (verversen, bijwerken, koppelen, afwijking oplossen, openen/activeren), incl.
  # idempotentie bij heropenen zonder opslaan.
  WRLCHECK="$DIR/.check-work-rule-library.mjs"
  if bundle_check "$DIR/check-work-rule-library.ts" "$WRLCHECK"; then node "$WRLCHECK" || STATUS=1; fi

  # Geavanceerde-CPM golf-0-checks (fase 2.9 — datamodel + plumbing default-inert, los van de CPM-cases).
  ACPMCHECK="$DIR/.advanced-cpm-check.mjs"
  if bundle_check "$DIR/check-advanced-cpm.ts" "$ACPMCHECK"; then node "$ACPMCHECK" || STATUS=1; fi

  # Samenvattingsrelatie-propagatie (vervolg op 489a9ef2): unit-/hostile-checks voor de PURE
  # `expandSummaryRelations`-functie (boomtopologie, cyclusvastheid, de MAX_EXPANDED_RELATIONS-klem)
  # — los van de vier end-to-end-vormen die via de echte store lopen (cases-edge.json,
  # "wbs-summary-relation-*") en los van de corpus-check hierboven.
  SUMEXPCHECK="$DIR/.summary-relation-expansion.mjs"
  if bundle_check "$DIR/check-summary-relation-expansion.ts" "$SUMEXPCHECK"; then node "$SUMEXPCHECK" || STATUS=1; fi

  # Toewijzingswijziging: één set gevolgregels (`invalidateForAssignmentChange`) over alle routes —
  # store, taakraster (gridtransactie) en `removeResource`; nivelleerpauzes + laag 3/4 weg,
  # importsplits blijven, bystanders ongemoeid.
  AICHECK="$DIR/.assignment-invalidation-check.mjs"
  if bundle_check "$DIR/check-assignment-invalidation.ts" "$AICHECK"; then node "$AICHECK" || STATUS=1; fi

  # "Project verplaatsen"-checks (pakket D1 — veld-voor-veld shift-verdicten, R7-feestdagendekking,
  # preview-zuiverheid en de R8/R9-guards; headless tegen de echte store + pure engine-helpers,
  # los van de CPM-cases in cases-move-project.json).
  MPCHECK="$DIR/.move-project-check.mjs"
  if bundle_check "$DIR/check-move-project.ts" "$MPCHECK"; then node "$MPCHECK" || STATUS=1; fi

  # T7b (plan-§9/O2-vervolg, orkestratorbesluit 2026-08-15 — optie B): projectstart-
  # bewerkbescherming — een LATERE `setProject({ startDate })` klemt wortel-ankers zonder
  # voorganger/constraint vooruit, met melding; geïmporteerde bestanden (loadState/
  # applyLoadedProject) raken dit pad niet. Headless tegen de echte store; registratie hier is de
  # eerste sinds T1 (baan M is klaar, `run.sh` was daarna weer vrij voor een nieuwe check).
  PSACHECK="$DIR/.project-start-anchor-check.mjs"
  if bundle_check "$DIR/check-project-start-anchor.ts" "$PSACHECK"; then node "$PSACHECK" || STATUS=1; fi

  # Een automatisch ingevulde werkelijke start valt nooit ná het werkelijke einde (critreview
  # claim 9): taakraster enkel/meer, store `setTaskProgress` en de dialoog-draft, dag- én uurtaak,
  # plus het blok van 3 rijen × (naam, 100%) dat vóór de fix als geheel werd geweigerd. Het
  # MCP-pad staat in tests/mcp/cases-auto-actual-start.ts.
  AUTOASCHECK="$DIR/.auto-actual-start-check.mjs"
  if bundle_check "$DIR/check-auto-actual-start.ts" "$AUTOASCHECK"; then node "$AUTOASCHECK" || STATUS=1; fi

  # "Taak bewerken" → Opslaan (taakmutaties-audit, bevindingen 4 en 10): dezelfde voortgangsregels
  # als het paneel (status, werkelijk einde bij 100%, resterende duur) en één undo-stap per Opslaan,
  # via exact de draft- en opslagfuncties van de dialoog. Browserkant: tests/browser/task-dialog-save.spec.ts.
  TDSCHECK="$DIR/.task-dialog-save.mjs"
  if bundle_check "$DIR/check-task-dialog-save.ts" "$TDSCHECK"; then node "$TDSCHECK" || STATUS=1; fi
  # Import/export-audit bevinding 6: dezelfde AF-default ("100 % zonder werkelijk einde" ⇒
  # statusdatum, anders de eigen geplande finish — nooit vandaag) in de store én in elke lezer
  # (`normalizeImportedProgress`), via de echte CSV-/IFC-/MSPDI-lezer en de store-open-actie.
  IPDCHECK="$DIR/.import-progress-default.mjs"
  if bundle_check "$DIR/check-import-progress-default.ts" "$IPDCHECK"; then node "$IPDCHECK" || STATUS=1; fi
  # Idem, vervolg: lege IFC-datumslots (`$`) worden geen "vandaag" (rekenslots ⇒ eigen geplande
  # datum, WORKPLAN-einde ⇒ leeg, feestdag zonder datum ⇒ geen feestdag).
  IEDSCHECK="$DIR/.ifc-empty-date-slots.mjs"
  if bundle_check "$DIR/check-ifc-empty-date-slots.ts" "$IEDSCHECK"; then node "$IEDSCHECK" || STATUS=1; fi
  # Idem: een ontbrekende geplande start (alle lezers) ⇒ projectstart, ontbrekende finish ⇒ start +
  # duur waar eenduidig — één gedeelde regel (`resolveMissingScheduleDates`), per lezer getoetst.
  IMSDCHECK="$DIR/.import-missing-schedule-dates.mjs"
  if bundle_check "$DIR/check-import-missing-schedule-dates.ts" "$IMSDCHECK"; then node "$IMSDCHECK" || STATUS=1; fi
  # Restduur in de eigen eenheid van de taak (G4): een urentaak houdt haar restduur in minuten plus
  # een onafgeronde werkdagfractie, via één regel voor paneel, raster, MCP en de lezers.
  RDCHECK="$DIR/.remaining-duration-check.mjs"
  if bundle_check "$DIR/check-remaining-duration.ts" "$RDCHECK"; then node "$RDCHECK" || STATUS=1; fi

  # Voortgang invullen via de UI (besluiten eigenaar, `engine/progressEntry.ts`): zonder statusdatum
  # gaat die op vandaag (Z1) — paneel, contextmenu, taakraster en "Taak bewerken", één undo-stap,
  # één melding. Browserkant: tests/browser/progress-entry.spec.ts.
  PECHECK="$DIR/.progress-entry.mjs"
  if bundle_check "$DIR/check-progress-entry.ts" "$PECHECK"; then node "$PECHECK" || STATUS=1; fi

  # Documentcontract-checks (audit P10, F1/F3 — key-gedreven capture/hydrate/reset, Snapshot-subset,
  # B3-regressie, recovery-round-trip; headless tegen de echte store, los van de CPM-cases).
  DCCHECK="$DIR/.document-contract-check.mjs"
  if bundle_check "$DIR/check-document-contract.ts" "$DCCHECK"; then node "$DCCHECK" || STATUS=1; fi

  CTTCHECK="$DIR/.custom-task-types-check.mjs"
  if bundle_check "$DIR/check-custom-task-types.ts" "$CTTCHECK"; then node "$CTTCHECK" || STATUS=1; fi

  RELSETPLANCHECK="$DIR/.relation-set-plan.mjs"
  if bundle_check "$DIR/check-relation-set-plan.ts" "$RELSETPLANCHECK"; then node "$RELSETPLANCHECK" || STATUS=1; fi
  # Audit "weergaven" bevinding 2: Tabel-kolommen Start/Einde tonen de datums van de Gantt-balk en
  # bewerken verzet alleen iets bij een echte wijziging; "Gepland einde" is geen dode invoer meer.
  TGSHOWNDATESCHECK="$DIR/.table-shown-dates.mjs"
  if bundle_check "$DIR/check-table-shown-dates.ts" "$TGSHOWNDATESCHECK"; then node "$TGSHOWNDATESCHECK" || STATUS=1; fi
  # W2-vervolg (besluit eigenaar "zoals MS Project"): een getypte start op een taak mét voorganger
  # wordt een beperking "Start niet eerder dan"; anders sprong de taak na F5 stil terug.
  STARTSNETCHECK="$DIR/.start-snet.mjs"
  if bundle_check "$DIR/check-start-snet.ts" "$STARTSNETCHECK"; then node "$STARTSNETCHECK" || STATUS=1; fi

  # Fase met een dag- en een urenkind (audit weergaven, bevinding 10): het fase-einde werd als
  # STRING-max opgerold ("…T13:00" > "…"), dus korter dan het dagkind. Nu als tijdstip met de
  # balkregel (`finishInstant`), in de rollup, de Gantt-balk en de afgeleide faseduur.
  SMFCHECK="$DIR/.summary-mixed-finish.mjs"
  if bundle_check "$DIR/check-summary-mixed-finish.ts" "$SMFCHECK"; then node "$SMFCHECK" || STATUS=1; fi

  # Mechanische Gantt-grenspoort (onderhoudbaarheidsprogramma plan 3): draait dezelfde AST-check
  # als npm run verify en bewijst met tijdelijke bronfixtures dat echte grenslekken rood worden,
  # terwijl woorden in commentaar en strings geen vals alarm geven.
  GBCHECK="$DIR/.gantt-boundaries.mjs"

  # B1c-W0.4/W0.1: `splitWalk.ts` — de ENE gedeelde H1-as-wandeling en dag-enumeratie voor
  # gesplitste taken (later geconsumeerd door splitBarGeometry/ResourceLoad/ResourceLeveler).
  SPLITWALKCHECK="$DIR/.split-walk.mjs"
  if bundle_check "$DIR/check-split-walk.ts" "$SPLITWALKCHECK"; then node "$SPLITWALKCHECK" || STATUS=1; fi

  SPLITEDITCHECK="$DIR/.check-split-edit.mjs"
  if bundle_check "$DIR/check-split-edit.ts" "$SPLITEDITCHECK"; then node "$SPLITEDITCHECK" || STATUS=1; fi

  # Issue #146-vervolg: een duurwijziging heeft langs store (`updateTask`) en taakraster (echte
  # gridtransactie: duurcel in beide invoervormen, mijlpaalcel) dezelfde gevolgen — gebruikersgaten
  # voorbij het nieuwe werktotaal vervallen, de taak blijft splitsbaar. MCP: tests/mcp/cases-splits.ts.
  DURATIONROUTESCHECK="$DIR/.check-duration-change-routes.mjs"
  if bundle_check "$DIR/check-duration-change-routes.ts" "$DURATIONROUTESCHECK"; then node "$DURATIONROUTESCHECK" || STATUS=1; fi

  # B1c-W0.1: `computeResourceLoad`/`computeHistogramReport` volgen nu de ECHTE werkdagen van een
  # taak — splitGaps-pauzedagen overgeslagen, mapping op de TAAKkalender i.p.v. onvoorwaardelijk de
  # projectkalender (via `enumerateTaskWorkDays`/`splitWalk.ts`).
  RESLOADSPLITSCHECK="$DIR/.resource-load-splits.mjs"
  if bundle_check "$DIR/check-resource-load-splits.ts" "$RESLOADSPLITSCHECK"; then node "$RESLOADSPLITSCHECK" || STATUS=1; fi

  # R1: `computeResourceLoad` levert per overbezette dag ook de REDEN (`overallocatedReasons`) —
  # `non-working-day` (resourcekalender kent de dag geen werkdag) vs. `over-capacity` (inzet groter
  # dan capaciteit > 0), zodat het histogram-tooltip en het waarschuwingenpaneel kunnen uitleggen
  # waaróm een dag rood staat.
  RESLOADREASONSCHECK="$DIR/.resource-load-reasons.mjs"
  if bundle_check "$DIR/check-resource-load-reasons.ts" "$RESLOADREASONSCHECK"; then node "$RESLOADREASONSCHECK" || STATUS=1; fi

  # B1c-W0.2/W0.3: `ResourceLeveler.ts` boekt (`bookDemandAt`) en meet de delay-eenheid nu ook op de
  # TAAKkalender, split-bewust — het derde (en laatste) gat naast de renderer (W0.4/W0.1) en
  # `computeResourceLoad` (W0.1).
  LEVELERSPLITSCHECK="$DIR/.leveler-splits.mjs"
  if bundle_check "$DIR/check-leveler-splits.ts" "$LEVELERSPLITSCHECK"; then node "$LEVELERSPLITSCHECK" || STATUS=1; fi

  # B1c-plan-2 taak 1 (M10): `levelingDelayMinutes` had in CPMSolver.shiftByLevelingDelay al
  # voorrang op `levelingDelay`, maar applyLeveling/clearLeveling en de leveler-baseline kenden
  # alleen `levelingDelay` — een stille no-op-familie op elk .mpp-geïmporteerd project. Plus de
  # eenmalige K8a-waarschuwing die het overschrijven van de sub-dag-precisie meldt.
  LEVELDELAYUNITSCHECK="$DIR/.leveling-delay-units.mjs"
  if bundle_check "$DIR/check-leveling-delay-units.ts" "$LEVELDELAYUNITSCHECK"; then node "$LEVELDELAYUNITSCHECK" || STATUS=1; fi

  # B1c-plan-2 taak 3: `scopeTaskIds` begrenst WAT er genivelleerd wordt — taken buiten de scope
  # behouden hun bestaande levelingDelay en tellen als vaste last, incl. de computePF-validatieplicht.
  LEVELERSCOPECHECK="$DIR/.leveler-scope.mjs"
  if bundle_check "$DIR/check-leveler-scope.ts" "$LEVELERSCOPECHECK"; then node "$LEVELERSCOPECHECK" || STATUS=1; fi

  # B1c-plan-2 taak 4: het uitloop-plafond (`overrunCeilingDays`) als per-taak-venster, met eigen
  # redenen (CEILING_TOO_TIGHT/CEILING_UNREACHABLE) i.p.v. een generiek capaciteitstekort.
  LEVELERCEILINGCHECK="$DIR/.leveler-ceiling.mjs"
  if bundle_check "$DIR/check-leveler-ceiling.ts" "$LEVELERCEILINGCHECK"; then node "$LEVELERCEILINGCHECK" || STATUS=1; fi

  # B1c-plan-2 taak 5: naad-hygiëne — kalender-haalbaarheid los van capaciteit, de nul-guard in de
  # conflictverzamelaar (spiegelt `fits`), en een eerlijke NO_WINDOW_IN_HORIZON-reden i.p.v. een
  # verzonnen "onvoldoende capaciteit" wanneer de scan simpelweg leegloopt.
  LEVELERSEAMCHECK="$DIR/.leveler-seam.mjs"
  if bundle_check "$DIR/check-leveler-seam.ts" "$LEVELERSEAMCHECK"; then node "$LEVELERSEAMCHECK" || STATUS=1; fi

  # B1c-plan-2 taak 6: het injecteerbare poolitem-grootboek (`LevelingPoolLedger`) als TWEEDE
  # capaciteitstoets naast de bestaande per-resource-toets — beide moeten slagen, boeken gebeurt
  # alleen bij een daadwerkelijk geplaatste taak (geen cascade), reden RESIDUAL_FULL.
  LEVELERPOOLLEDGERCHECK="$DIR/.leveler-pool-ledger.mjs"
  if bundle_check "$DIR/check-leveler-pool-ledger.ts" "$LEVELERPOOLLEDGERCHECK"; then node "$LEVELERPOOLLEDGERCHECK" || STATUS=1; fi

  # B1c-plan-2 taak 9: de onderbreek-modus (`allowSplits`) — dag-voor-dag-plaatsing als fallback ná
  # een mislukte aaneengesloten scan, met leveling-gaten (`LevelingResult.gaps`) op WORKTIME+
  # completion-0-taken (dag- én uur-modus, eigenaarsbesluit 2026-08-31), nooit op ELAPSEDTIME of een
  # gestarte taak, en met behoud van bestaande importsplits.
  LEVELERSPLITMODECHECK="$DIR/.leveler-splitmode.mjs"
  if bundle_check "$DIR/check-leveler-splitmode.ts" "$LEVELERSPLITMODECHECK"; then node "$LEVELERSPLITMODECHECK" || STATUS=1; fi

  # B1c-plan3 taak 2: `applyLeveling` schrijft scope-behoudend en schrijft ook `splitGaps`;
  # `clearLeveling` wist ook de leveling-gaten (met een no-op-guard die gaten meetelt); de
  # motor-baseline is idempotent in de onderbreek-modus (geen accumulatie bij een tweede run).
  APPLYLEVELINGSCOPECHECK="$DIR/.apply-leveling-scope.mjs"
  if bundle_check "$DIR/check-apply-leveling-scope.ts" "$APPLYLEVELINGSCOPECHECK"; then node "$APPLYLEVELINGSCOPECHECK" || STATUS=1; fi

  # Poort `verify-i18n-keys` (in `verify:i18n`): geen cast op een vertaalsleutel. Bewijst dat elke
  # castvorm op t/tX/i18n.t rood wordt en `as const`, commentaar en andere functies niet.
  I18NKEYSCHECK="$DIR/.i18n-keys.mjs"
  # Datumvrije detectorcheck: één keer, niet in de tijdzone-matrix (zie "Datumvrije detectorchecks"
  # bij de matrix onderaan).
  if bundle_check "$DIR/check-i18n-keys.ts" "$I18NKEYSCHECK"; then
    node "$I18NKEYSCHECK" || STATUS=1
  fi

  # Rapportexport #21/#54: volg-weergave (viewRows→renderReport), statuslijn (statusDate/progress),
  # kleurmodi + legenda — via opnemende Draw2D, zelfde renderer als preview én vector-PDF.
  PRTEXPCHECK="$DIR/.print-report.mjs"
  if bundle_check "$DIR/check-print-report.ts" "$PRTEXPCHECK"; then node "$PRTEXPCHECK" || STATUS=1; fi

  # Mechanische ownershippoort voor storegebonden runtimecode. Draait de echte repositorycheck en
  # bewijst met tijdelijke bronfixtures dat value-singletons en adapterlogica worden geweigerd,
  # terwijl commentaar en type-only imports geen vals alarm geven.
  SRBCHECK="$DIR/.store-runtime-boundaries.mjs"

  # Export-guard (bevinding K7). Exports schrijven CPM-datums naar derden; zonder guard ging een
  # verouderde planning het bestand in. De subtiele helft: na een cyclus staat `scheduleStale` al
  # op false terwijl `task.time` oud is, dus een guard op alleen die vlag exporteert stil verkeerd.
  EXPCHECK="$DIR/.export-guard.mjs"
  if bundle_check "$DIR/check-export-guard.ts" "$EXPCHECK"; then node "$EXPCHECK" || STATUS=1; fi

  # STEP-string-veiligheid (bevinding K2). De parser was string-onveilig in drie lagen (sectie-split,
  # commentaar-strip, entity-regex) en de writer interpoleerde naam/auteur/bedrijf RAUW in de header.
  # `);`, `(…)` en `ENDSEC;` zijn normale plantekst; het ergste geval was een STILLE duurwijziging
  # bij opslaan+heropenen. Draait de echte keten store→writeIFC→readIFC per faalvector, plus een
  # onafhankelijke syntaxcontrole op de FILE_NAME-header.
  SSCHECK="$DIR/.step-strings.mjs"
  if bundle_check "$DIR/check-step-strings.ts" "$SSCHECK"; then node "$SSCHECK" || STATUS=1; fi

  # Recovery-integriteit (bevinding K4). `readIFC` had NUL throws: een afgekapte snapshot leverde
  # stil een gedeeltelijk hersteld document op (bij 80% afkappen: alle taken, NUL relaties — een
  # planning die compleet oogt en geen logicanetwerk heeft), waarna clearRecovery() hem opruimde.
  # Deze batterij eist dat onzin-invoer en afgekapte bestanden een IfcParseError gooien, én dat een
  # leeg-maar-geldig project (0 taken) gewoon doorparst — dat laatste borgt het INGETROKKEN
  # voorstel om snapshots op taakaantal te filteren.
  RECCHECK="$DIR/.recovery-integrity.mjs"
  if bundle_check "$DIR/check-recovery-integrity.ts" "$RECCHECK"; then node "$RECCHECK" || STATUS=1; fi

  # Opslaan over een projectbestand van de gebruiker (Tauri): plugin-fs truncate't eerst, dus een
  # volle schijf of crash midden in de write kapte het bestand af. Deze batterij bewijst de
  # schrijf-en-vervang-route tegen een nep-fs met exact die semantiek, plus de terugvallen (scope,
  # geweigerde rename, links) en dat elke Tauri-schrijfroute naar een gebruikersbestand erdoor loopt.
  UFWCHECK="$DIR/.user-file-write.mjs"
  if bundle_check "$DIR/check-user-file-write.ts" "$UFWCHECK"; then node "$UFWCHECK" || STATUS=1; fi

  # S2: werkelijk automatisch opslaan is nadrukkelijk geen crashherstel. De controller bewaakt
  # het bestaande schrijfdoel, single-flight, nieuwste-run en de dirty-race zonder browser/Tauri-I/O.
  AACHECK="$DIR/.actual-autosave.mjs"
  if bundle_check "$DIR/check-actual-autosave.ts" "$AACHECK"; then node "$AACHECK" || STATUS=1; fi

  # Automatisch berekenen + rekenfout (review taakmutaties, bijvangst A): een mislukte berekening
  # mocht geen herbereken-lus starten via haar eigen melding (~10 solves/s, teller ×42 in 3 s).
  # Echte rem (failedSolveGate) op een geïsoleerde storecontext; pas een echte invoerwijziging
  # rekent opnieuw. De hook zelf met echte timers: tests/browser/auto-calc-stale.spec.ts.
  AUTOCALCCHECK="$DIR/.auto-calc-cpm.mjs"
  if bundle_check "$DIR/check-auto-calc-cpm.ts" "$AUTOCALCCHECK"; then node "$AUTOCALCCHECK" || STATUS=1; fi

  # T1: de duur-eenheid hoort bij de taak, inclusief kalenderplaatsing, legacy-migratie,
  # compacte presentatie en IFC-roundtrip.
  T1DURCHECK="$DIR/.task-duration-unit.mjs"
  if bundle_check "$DIR/check-task-duration-unit.ts" "$T1DURCHECK"; then node "$T1DURCHECK" || STATUS=1; fi

  # K2: scalaire pauzevelden leiden effectief werktijd af, blokkeren ongeldige patronen en
  # overleven IFC, undo/redo en documentwissel.
  BREAKCHECK="$DIR/.calendar-breaks.mjs"
  if bundle_check "$DIR/check-calendar-breaks.ts" "$BREAKCHECK"; then node "$BREAKCHECK" || STATUS=1; fi

  # H7: kalenderidentiteit door de IFC-round-trip — scalar werktijd bij meer banden, en een scalaire
  # kalender met urentaak blijft scalair (bibliotheekkopie direct na heropenen niet meer "wijkt af").
  CALIDCHECK="$DIR/.ifc-calendar-identity.mjs"
  if bundle_check "$DIR/check-ifc-calendar-identity.ts" "$CALIDCHECK"; then node "$CALIDCHECK" || STATUS=1; fi

  # IFC-round-trip-contract (fase 3, P11, bevinding A2/F2): writeIFC→readIFC veld-voor-veld + idempotentie +
  # KNOWN_GAPS. De compile-afdwinging van de fixture-volledigheid (`satisfies Required<...>`) zit in
  # `npm run typecheck:tests`, dat alle check-*.ts typecheckt.

  ACTIVATIONCHECK="$DIR/.document-activation.mjs"
  if bundle_check "$DIR/check-document-activation.ts" "$ACTIVATIONCHECK"; then node "$ACTIVATIONCHECK" || STATUS=1; fi

  RTCHECK="$DIR/.ifc-roundtrip-check.mjs"
  if bundle_check "$DIR/check-ifc-roundtrip.ts" "$RTCHECK"; then node "$RTCHECK" || STATUS=1; fi

  SCHEDPROFRTCHECK="$DIR/.scheduling-profile-roundtrip.mjs"
  if bundle_check "$DIR/check-scheduling-profile-roundtrip.ts" "$SCHEDPROFRTCHECK"; then node "$SCHEDPROFRTCHECK" || STATUS=1; fi
  # Rekenprofielen (plan 2026-09-22): solver-invoer, lezerprofielen, melding, afnemers, bewerkmodel,
  # store-acties en de conventiegrens van de motor. Vooraf bedraad in M1 zodat banen C en D run.sh
  # niet hoeven aan te raken.
  SOLVEINPUTCHECK="$DIR/.solve-input.mjs"
  if bundle_check "$DIR/check-solve-input.ts" "$SOLVEINPUTCHECK"; then node "$SOLVEINPUTCHECK" || STATUS=1; fi
  IMPORTPROFILECHECK="$DIR/.import-profile.mjs"
  if bundle_check "$DIR/check-import-profile.ts" "$IMPORTPROFILECHECK"; then node "$IMPORTPROFILECHECK" || STATUS=1; fi
  # Gebruikstest 24-09, B1: P6 → ander profiel → P6 geeft byte-gelijke datums (de solve schrijft
  # scheduleFinish niet meer terug), ook na opslaan als IFC en heropenen.
  PROFILESWITCHDATESCHECK="$DIR/.profile-switch-dates.mjs"
  if bundle_check "$DIR/check-profile-switch-dates.ts" "$PROFILESWITCHDATESCHECK"; then node "$PROFILESWITCHDATESCHECK" || STATUS=1; fi
  # B1-vervolg (critreview 24-09): het ingevoerde einde van een urentaak blijft coherent met start + duur
  # aan de invoerkant (nieuwe taak, updateTask, grid, MCP), nu de solve het niet meer terugschrijft.
  HOURINPUTFINISHCHECK="$DIR/.hour-input-finish.mjs"
  if bundle_check "$DIR/check-hour-input-finish.ts" "$HOURINPUTFINISHCHECK"; then node "$HOURINPUTFINISHCHECK" || STATUS=1; fi
  CONVBOUNDARYCHECK="$DIR/.conventions-boundary.mjs"

  # Issue #145: de afgeleide duur/datums van een verzameltaak. De afleiding telt werkdagen; dat ze
  # geen lokale tijd leest, bewaakt tz-reads.mjs.
  SUMDUR="$DIR/.summary-duration.mjs"
  if bundle_check "$DIR/check-summary-duration.ts" "$SUMDUR"; then node "$SUMDUR" || STATUS=1; fi

  # Voortgang en status van een verzameltaak: altijd afgeleid uit de bladen (gewogen, gelijk aan het
  # WBS-rapport), met de uitzonderingen van de datum-rollup, en alleen-lezen in paneel/raster/setters.
  SUMPROG="$DIR/.summary-progress.mjs"
  if bundle_check "$DIR/check-summary-progress.ts" "$SUMPROG"; then node "$SUMPROG" || STATUS=1; fi

  # Werkelijke datums van een verzameltaak: afgeleid uit de bladen in dezelfde rollup (vroegste
  # start; laatste einde pas als alle bladen klaar zijn), alleen-lezen, met dezelfde uitzonderingen;
  # exports, IFC-round-trip en de verplaats-telling volgen.
  SUMACT="$DIR/.summary-actuals.mjs"
  if bundle_check "$DIR/check-summary-actuals.ts" "$SUMACT"; then node "$SUMACT" || STATUS=1; fi

  # Datums zoals opgeslagen (issue #63) — de pure laag: aanwezigheidsregistratie, verschiltelling,
  # reconstructie. Betreden/verlaten en de undo-keten volgen later (aparte taak, hangt de store/UI
  # eraan). De reconstructie rekent met datums; dat ze geen lokale tijd leest, bewaakt tz-reads.mjs.
  RECDATES="$DIR/.check-recorded-dates.mjs"
  if bundle_check "$DIR/check-recorded-dates.ts" "$RECDATES"; then node "$RECDATES" || STATUS=1; fi

  # Eigenaarsbesluit 2026-09-09 — "datums zoals opgeslagen" voor ÁLLE formaten: de lezers van
  # P6 XML/MSPDI/CSV (en corpus-optioneel .mpp) leveren het bak-4-kanaal, en de IFC-herkomst
  # ('ifc' vs 'ifc-own' + OPS_ImportProvenance) stuurt het heropen-beleid (optie B).
  RECFORMATS="$DIR/.check-recorded-times-formats.mjs"
  if bundle_check "$DIR/check-recorded-times-formats.ts" "$RECFORMATS"; then node "$RECFORMATS" || STATUS=1; fi
  # Issue #27 etappe 2: de voortgangsimport — matching (overrides → id → WBS-terugval), handmatige
  # koppelingen, no-op-tolerantie, per-rij-weigeringen en de undo-kosten van één blad (= één stap).
  PICHECK="$DIR/.progress-import.mjs"
  if bundle_check "$DIR/check-progress-import.ts" "$PICHECK"; then node "$PICHECK" || STATUS=1; fi
  # CSV-lezer/-schrijver (audit import/export): "Completion (%)" via dezelfde percentageparser als de
  # voortgangsimport, de gedeelde prioriteit-default, uur-lags in de korte lag-notatie van de app en
  # de decimale komma waar die eenduidig is.
  CSVIMPCHECK="$DIR/.csv-import.mjs"
  if bundle_check "$DIR/check-csv-import.ts" "$CSVIMPCHECK"; then node "$CSVIMPCHECK" || STATUS=1; fi

  # Issue #27 etappe 3: de `.xlsx`-laag onder het voortgangsblad. Vier batterijen, van onder naar
  # boven: de XML-/serialdatum-primitieven, de eigen ZIP-schrijver en -lezer (inclusief de
  # zip-bom- en Zip64-weigeringen), de OOXML-schrijver van het blad (kindvolgordes, bescherming,
  # invoervalidatie) en ten slotte `parseProgressXlsx` met de ECHTE round-trip door beide.
  XLSXPRIMCHECK="$DIR/.xlsx-primitives.mjs"
  if bundle_check "$DIR/check-xlsx-primitives.ts" "$XLSXPRIMCHECK"; then node "$XLSXPRIMCHECK" || STATUS=1; fi
  PIXLSXCHECK="$DIR/.progress-import-xlsx.mjs"
  if bundle_check "$DIR/check-progress-import-xlsx.ts" "$PIXLSXCHECK"; then node "$PIXLSXCHECK" || STATUS=1; fi

  # ── Automatisch meegenomen checks ──────────────────────────────────────────────────────────
  # Elke check-*.ts zonder eigen `bundle_check`-regel hierboven (zie de check-scriptinventaris
  # bovenin). Zelfde mechanisme als een gerichte run: bundelen en draaien.
  for name in "${AUTO_CHECK_SCRIPTS[@]}"; do
    out="$DIR/.${name%.ts}.mjs"
    if bundle_check "$DIR/$name" "$out"; then node "$out" || STATUS=1; fi
  done
  unset -f node
  PLAN_ACTIVE=0
fi

# ── Losse check-bestanden bij een gerichte run (argumentvorm check-*.ts) ───────────────────
# Zelfde `bundle_check`-mechanisme als hierboven, maar dan alleen voor de expliciet gevraagde
# bestanden — dus geen esbuild-kosten voor de overige check-batterijen. Twee checks forceren in
# de volledige run bewust OPS_RELAX_PERF=0 (zware, tijdzone-onafhankelijke performance-poorten);
# dat gedrag wordt hier gespiegeld zodat een gerichte aanroep niet stilzwijgend een relaxte
# omgevingsvariabele van de aanroepende shell overneemt.
if [ "${#CHECK_NAMES[@]}" -gt 0 ]; then
  for name in "${CHECK_NAMES[@]}"; do
    base="${name%.ts}"
    out="$DIR/.$base.mjs"
    if bundle_check "$DIR/$name" "$out"; then
      case "$base" in
        check-reports)
          LC_ALL=nl_NL.UTF-8 LANG=nl_NL.UTF-8 node "$out" || STATUS=1
          ;;
        check-task-grid-performance|check-task-grid-paste-performance)
          OPS_RELAX_PERF=0 node "$out" || STATUS=1
          ;;
        *)
          node "$out" || STATUS=1
          ;;
      esac
    fi
  done
fi

if [ "$HARNESS_OK" -eq 1 ]; then
  # Bij een gerichte run met uitsluitend check-*.ts-argumenten is FILES leeg; de harness dan
  # toch aanroepen zou alleen een verwarrende "TOTAAL: 0/0" opleveren.
  if [ "$RUN_HOLIDAYS" -eq 1 ]; then
    plan_add harness.ts "" "$OUT" "" "$OUT" "${FILES[@]}"
  elif [ "${#FILES[@]}" -gt 0 ]; then
    node "$OUT" "${FILES[@]}" || STATUS=1
  fi
  # Minutenmodel (fase F0): elke
  # dagcase nog twee keer op de tijdas in minuten, vergeleken op dagniveau. Run 1 met de dagenmaat,
  # run 2 met de urenmaat. Alleen in de volledige run, niet in de tijdzone-matrix. Het oordeel is het
  # vangnet `minute-model-runs.json`: een case die erbij komt of eraf gaat, is rood.
  if [ "$RUN_HOLIDAYS" -eq 1 ]; then
    plan_add harness.ts#minutenmodel-1 "" "" OPS_MINUTE_MODEL_RUN=1 "$OUT" "${FILES[@]}"
    plan_add harness.ts#minutenmodel-2 "" "" OPS_MINUTE_MODEL_RUN=2 "$OUT" "${FILES[@]}"
  fi
else
  echo "XX  cases overgeslagen: de harness kon niet gebundeld worden (zie de fout hierboven)"
fi

# ── Tijdzone-matrix ────────────────────────────────────────────────────────────────────────
# Elke check draait één keer in UTC. Een check die de lokale tijdzone leest, draait daarna ook in de
# vier zones hieronder; die checks staan in zone-checks.txt. Of een check de tijdzone leest, meet
# planning-pool.mjs in elke run met tz-reads.mjs (lokale Date-getters en -setters, Date als tekst,
# new Date(jaar, maand, …), een geldige datumtekst zonder zone, Intl.DateTimeFormat zonder timeZone),
# ook in workers en node-subprocessen. Leest een check buiten zone-checks.txt de tijdzone, dan is hij
# rood, al in de UTC-run. Zo vangt de meting een lokale getter ook als de zone de uitkomst toevallig
# niet verandert.
# Niet als lezen telt het huidige moment: een `new Date()` zonder argument, en de vier functies die
# "nu" in lokale tijd omzetten (localTodayIso, localNowOnDayAxis, createDefaultCalendar,
# replaceCopyTime). Een andere zone test daar alleen een ander uur; check-vandaag-lokaal toetst die
# omzetting zelf in elke zone.
#
#   America/New_York  negatieve offset met zomertijd: de klassieke "dag valt terug"-zone
#   Pacific/Midway    UTC−11, de grootste terugval
#   Pacific/Auckland  UTC+12/+13, de grootste vooruitsprong
#   Atlantic/Azores   kantelt over UTC+0/−1, dus vangt fouten die pas in de wintertijd zichtbaar worden
# Alleen bij een volledige run.
#
# Parallel sinds 2026-09 (besluit werkwijze 4c), per run sinds 2026-10-31: scripts/planning-pool.mjs
# zet de gewone runs en de zone-runs in één rij en draait hoogstens OPS_PLANNING_JOBS processen tegelijk
# (standaard 4; OPS_PLANNING_JOBS=1 = één tegelijk). Dat kan veilig: de checks die
# bestanden schrijven doen dat in een eigen mkdtemp-map, onder een eigen TMPDIR per proces, geen check
# opent een poort, en de twee zware performance-poorten draaien alleen, nadat de rij leeg is. De
# tijdgevoelige checks (o.a. de 100-ms-grenzen in grid-nav/task-grid-selection en de tijdslimieten van
# de .mpp-lezer) draaiden al onder deze belasting in de matrix.
if [ "$RUN_HOLIDAYS" -eq 1 ]; then
  ZONES=(America/New_York Pacific/Midway Pacific/Auckland Atlantic/Azores)
  PLAN_FILE="$(plan_write)"
  if [ "$LIST_ONLY" -eq 1 ]; then
    node "$ROOT/scripts/planning-pool.mjs" list "$PLAN_FILE" >&3
    rm -f "$PLAN_FILE"
    exit "$STATUS"
  fi
  POOL_ARGS=()
  if [ -n "$SHARD" ]; then POOL_ARGS+=("--shard=$SHARD"); fi
  if [ -n "$MANIFEST" ]; then POOL_ARGS+=("--manifest=$MANIFEST"); fi
  node "$ROOT/scripts/planning-pool.mjs" run "$PLAN_FILE" "$DIR/expected-checks.txt" "${POOL_ARGS[@]}" || STATUS=1
  rm -f "$PLAN_FILE"
fi

# ── Waarschuwing bij een gerichte run ───────────────────────────────────────────────────────
# RUN_HOLIDAYS is exact 0 wanneer er argumenten meegegeven zijn (zie de argumentafhandeling
# hierboven). Het aantal overgeslagen check-batterijen wordt dynamisch geteld door dit script
# zelf te lezen — geen los bijgehouden getal dat kan verouderen zodra er een check bij komt of
# verdwijnt. De regel-vorm (`if bundle_check "$DIR/check-...`) filtert het documentatievoorbeeld
# in het commentaar boven `bundle_check` eruit: die staat op een `#`-regel.
#
# Twee dingen die hier bewust anders zijn dan de eerste versie van deze paragraaf:
#  1. `"${BASH_SOURCE[0]}"` i.p.v. het hardgecodeerde `"$DIR/run.sh"`, en de hele grep-pijplijn
#     eindigt op `|| true`. Onder `set -euo pipefail` faalt een `VAR=$(pijplijn)`-toewijzing zodra
#     één stap in de pijplijn niets vindt (bijv. na een naamswijziging van deze regelvorm) — de
#     assignment krijgt dan exitcode 1, en `set -e` doodt het script VOORDAT de banner of
#     `exit "$STATUS"` bereikt wordt: een groene gerichte run eindigt dan als stille exitcode 1.
#     `|| true` maakt lege uitvoer (dus `wc -l` = 0) het ergste geval, nooit een crash.
#  2. De telling gaat via WIRED_CHECK_NAMES (de daadwerkelijke namen, niet alleen een aantal) en
#     REQUESTED_CHECK_NAMES (een SET, geen array) i.p.v. `TOTAL - ${#CHECK_NAMES[@]}`. Dat oude
#     verschil loog in twee gevallen: een dubbel opgegeven check (`check-x.ts check-x.ts`) trok
#     twee van het totaal af terwijl er maar één overgeslagen werd, en een check-bestand dat wel
#     op schijf staat maar niet via een `bundle_check`-regel is aangesloten (een wees, zie de
#     check-scriptinventaris hierboven) telde toch mee als "gedraaid" zodra je 'm als argument gaf.
#     Sinds checks zonder eigen regel automatisch meedraaien, telt AUTO_CHECK_SCRIPTS hier mee:
#     het totaal is precies wat een volledige run draait (alles behalve CHECK_SCRIPT_ALLOWLIST).
if [ "$RUN_HOLIDAYS" -eq 0 ]; then
  mapfile -t WIRED_CHECK_NAMES < <( { grep -E '^[[:space:]]*if bundle_check "\$DIR/check-' "${BASH_SOURCE[0]}" \
    | grep -oE 'check-[A-Za-z0-9_-]+\.ts'; printf '%s\n' "${AUTO_CHECK_SCRIPTS[@]}"; } | grep . | sort -u || true)
  TOTAL_CHECK_SCRIPTS="${#WIRED_CHECK_NAMES[@]}"
  declare -A REQUESTED_CHECK_NAMES=()
  for n in "${CHECK_NAMES[@]}"; do REQUESTED_CHECK_NAMES[$n]=1; done
  SKIPPED_CHECK_COUNT=0
  for n in "${WIRED_CHECK_NAMES[@]}"; do
    if [ -z "${REQUESTED_CHECK_NAMES[$n]:-}" ]; then
      SKIPPED_CHECK_COUNT=$((SKIPPED_CHECK_COUNT + 1))
    fi
  done
  echo ""
  echo "############################################################################"
  echo "##  GERICHTE RUN — dit is niet de volledige poort."
  echo "##  $SKIPPED_CHECK_COUNT van de $TOTAL_CHECK_SCRIPTS check-*.ts-regressiebatterijen zijn"
  echo "##  overgeslagen, plus de tijdzone-matrix onderaan dit script."
  echo "##  Draai 'bash tests/planning/run.sh' zonder argumenten voor de volledige poort"
  echo "##  vóór je op dit resultaat vertrouwt (bijv. vóór een commit of PR)."
  echo "############################################################################"
fi

# ── Eindoordeel ─────────────────────────────────────────────────────────────────────────────
# Eén regel die altijd klopt met de exitcode. Tussenregels als "(alles groen)" of "TZ …: groen"
# gaan elk maar over hun eigen deel; deze regel gaat over de hele run.
echo ""
if [ "$STATUS" -eq 0 ]; then
  echo "EINDOORDEEL planningssuite: GROEN (exit 0)"
else
  echo "EINDOORDEEL planningssuite: ROOD (exit $STATUS) — zoek hierboven naar regels met 'XX' of 'ROOD'"
fi
exit "$STATUS"
