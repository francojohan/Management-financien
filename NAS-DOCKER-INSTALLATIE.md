# VermogenBeheer — Standalone NAS Docker Installatie

Deze handleiding legt uit hoe u **VermogenBeheer** volledig zelfstandig en 100% privé op uw eigen NAS (Synology, QNAP, TrueNAS, Unraid of Linux/Raspberry Pi) draait, zonder verbindingen naar Google, Firebase of andere externe diensten.

## Wat u krijgt
- **Volledig offline & privé:** Geen Firebase, geen Google-login en geen externe koppelingen.
- **Meerdere volledig gescheiden accounts:** Elk account is beveiligd met een eigen wachtwoord en krijgt een **eigen, afzonderlijk SQLite-databasebestand** in `./data/accounts/<account-id>.db`. Accounts kunnen elkaars gegevens niet zien.
- **Eenvoudige overzetting:** Exporteer eerst een **Back-up JSON** uit uw originele Google AI Studio / Firebase-app en laad dat bestand in één klik in op uw NAS.

---

## Stap 1 — Huidige gegevens veiligstellen (optioneel)
1. Open uw originele **VermogenBeheer**-app (Google / Firebase).
2. Klik rechtsboven op **Back-up JSON** (en eventueel ook **Back-up Excel**).
3. Bewaar het gedownloade `.json`-bestand op uw computer.

## Stap 2 — App op uw NAS zetten
1. Download dit project als ZIP vanuit Google AI Studio en pak het uit in een map op uw NAS, bijvoorbeeld:
   `/volume1/docker/vermogenbeheer`
2. Open een terminal (SSH) in die map — of gebruik **Container Manager (Synology) → Project → Maken** met het aanwezige `docker-compose.yml`-bestand.
3. Start de container:
   ```bash
   docker compose up -d --build
   ```

## Stap 3 — Openen & account "Johan" instellen
1. Open op uw laptop of smartphone in de browser:
   `http://<IP-ADRES-VAN-UW-NAS>:3000`
2. Bij de eerste keer openen staat het eerste account al voorgesteld onder de naam **Johan**.
3. Kies uw eigen sterke wachtwoord (minstens 8 tekens) en klik op **Account met eigen database aanmaken**.
4. Wilt u uw eerdere gegevens uit Firebase overzetten? Ga naar **Import & Back-up** en klik op **Herstel JSON back-up**, en kies het `.json`-bestand uit Stap 1.

## Extra accounts aanmaken
- Klik in de zijbalk op **Afmelden** en kies op het inlogscherm het tabblad **Nieuw account**.
- Ieder extra account kiest een eigen gebruikersnaam en wachtwoord en krijgt automatisch een eigen afzonderlijk databasebestand in `./data/accounts/`.

## Back-ups van uw NAS-map
Alle accounts en databases staan overzichtelijk in de map `./data/`:
- `./data/accounts.db` — gebruikersnamen en versleutelde wachtwoorden (scrypt)
- `./data/accounts/<id>.db` — één apart databasebestand per account

## Automatische Docker-updates via GitHub Container Registry (GHCR)
Bij elke push naar `main` of `master` bouwt de GitHub Action (`.github/workflows/docker-publish.yml`) automatisch een multi-architecture Docker image (`linux/amd64` en `linux/arm64`) en publiceert die naar:

`ghcr.io/<uw-github-gebruikersnaam>/<uw-repository>:latest`

U kunt in `docker-compose.yml` dan desgewenst `build:` vervangen door `image: ghcr.io/<uw-github-gebruikersnaam>/<uw-repository>:latest` en met `docker compose pull && docker compose up -d` updaten.

Optioneel kunt u voor de AI-assistent op uw NAS omgevingsvariabelen toevoegen aan `docker-compose.yml`:
- Voor Gemini: `GEMINI_API_KEY=<uw-sleutel>`
- Voor een lokale Ollama-server op uw NAS/netwerk: `AI_PROVIDER=ollama`, `OLLAMA_BASE_URL=http://<ollama-ip>:11434`, `OLLAMA_MODEL=llama3.1:8b`

## Bereikbaarheid vanaf uw smartphone (buitenshuis)
Voor veilige toegang vanaf uw smartphone onderweg raden we **Tailscale** of uw NAS **VPN / HTTPS reverse proxy** (bijv. Synology Reverse Proxy met Let's Encrypt) aan, zodat uw verkeer altijd versleuteld blijft.
