# P2000-server Post Diessen

**Dit is een informatiescherm en geen vervanging van de officiële alarmering.** Vertrouw op je pager.

Een achtergrondtaak vraagt elke 30 seconden twee bronnen op, ook als er geen scherm open staat: LiveAlarmering.nl en 112-nu.nl. Meldingen voor de eigen capcodes worden ontdubbeld en in een eigen database bewaard. Het dashboard leest alleen die database, en het antwoord is versleuteld.

- `src/bronnen.js`: capcodes, voertuignummers en een omzetter per bron
- `src/index.js`: ophalen, filteren, bewaren en het antwoord voor het dashboard
- `test/controle.mjs`: controles, draaien met `node test/controle.mjs`

Goed om te weten:

- 112-nu vermeldt voertuignummers in plaats van capcodes; `VOERTUIGEN` koppelt die aan elkaar.
- De tijden van 112-nu hebben het label UTC, maar zijn Nederlandse tijd.
- Bij zorgmeldingen worden straat en omschrijving niet bewaard.
- 112-nu staat gebruik van de feed toe als er een link naar 112-nu.nl op de site staat.
- De sleutel van LiveAlarmering staat alleen bij Cloudflare, als geheim `LIVEALARMERING_SLEUTEL`. Zet hem nooit in dit project.

`/controle` op het adres van de server laat zien of beide bronnen werken.
