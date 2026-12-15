# Maandagjob

Dit bestand legt de dag vast; het maakt geen schedule aan. De geplande taak staat in T3 op aia09-mp50.
Besluit: eigenaar, gesprek 2026-10-22. De dag is verplaatst van zaterdag naar maandag: besluit Ethan, 2026-11-07.

- Host: **aia09-mp50**, geplande T3-taak met `freshSession`, in de vaste T3-thread van de release, op Claude Opus 5.5 met effort medium (besluit Ethan, 2026-12-14 en
  2026-12-15: het Codex-weekbudget stopte de release van 14 december twee keer).
- Tijdzone: **Europe/Amsterdam**. De taak begint bij het aflopen van de weekendstop (besluit Ethan, 2026-12-12).
- Schedule: `{"type":"fixed_time","timeOfDay":"00:01","weekdays":[1]}`.
- De taak vertaalt en beoordeelt nieuwe UI-pakketten standaard in [bundels per taal](../update-ui-lang/t3-stations.md#bundels).
  Elke bundel krijgt een aparte nalezer. De taak controleert elk pakket afzonderlijk vóór toepassing.
- De thread volgt de [release-skill](SKILL.md): hij start `scripts/release/run.mjs` via `scripts/release/start.sh` en geeft elke `RELEASE-STOP`
  letterlijk door in zijn eindrapport, voor Ethan. Geen eindtijd; de weekendstop (zaterdag 23:00 tot maandag 00:01) en zondag blijven.
- Het eindrapport noemt per fase de doorlooptijd (wachten op browsertests, vertalen, release-PR, bouwen en publiceren,
  wiki en website), met de tijden uit `~/.local/state/ops-release/run-*.log`. De langste fase komt bovenaan, met de oorzaak.
