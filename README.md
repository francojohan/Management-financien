# VermogenBeheer (Management-financien)

[English](#english) | [Nederlands](#nederlands)

---

## English

### What is this?
**VermogenBeheer** is a self-hosted, 100% offline and privacy-first personal finance and wealth management application.
- **No external services:** Runs completely standalone without Firebase, Google login, or external cloud dependencies.
- **Isolated multi-account support:** Each user account is password-protected (scrypt) and gets its own separate SQLite database file (`<account-id>.db`), so accounts cannot access each other's data.
- **Easy backup & migration:** Supports JSON and Excel export/import.

### Deployment (Docker / TrueNAS SCALE)

A multi-arch (`linux/amd64`, `linux/arm64`) Docker image is automatically published to GitHub Container Registry:
```
ghcr.io/francojohan/management-financien:latest
```

> **Note on private packages:** If the GHCR package is not set to **Public**, log in on your host/NAS first using a GitHub Personal Access Token with `read:packages` scope:
> ```bash
> sudo docker login ghcr.io -u <YOUR_GITHUB_USERNAME>
> ```

#### Option 1: TrueNAS SCALE (Install via YAML)
Go to **Apps → Discover Apps → ⋮ → Install via YAML**, name it `vermogenbeheer`, and paste (replace `/mnt/Main/appdata/vermogenbeheerdata` with your dataset path):

```yaml
services:
  vermogenbeheer:
    image: ghcr.io/francojohan/management-financien:latest
    container_name: vermogenbeheer
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - PORT=3000
      - DATA_DIR=/app/data
    volumes:
      - /mnt/Main/appdata/vermogenbeheerdata:/app/data
```

*(The container runs as user `node` with UID/GID `1000`. Make sure your host dataset/directory is writable by UID/GID `1000`.)*

#### Option 2: Docker Compose
```bash
docker compose up -d
```
Data is persisted in `./data`.

#### Option 3: Docker CLI (Bash)
```bash
mkdir -p /path/to/data/accounts
chown -R 1000:1000 /path/to/data

docker run -d \
  --name vermogenbeheer \
  --restart unless-stopped \
  -p 3000:3000 \
  -e NODE_ENV=production \
  -e PORT=3000 \
  -e DATA_DIR=/app/data \
  -v /path/to/data:/app/data \
  ghcr.io/francojohan/management-financien:latest
```

Open `http://<NAS-IP>:3000` in your browser to create your first account.

---

## Nederlands

### Wat is dit?
**VermogenBeheer** is een zelf-gehoste, 100% offline en privacyvriendelijke applicatie voor persoonlijk financieel en vermogensbeheer.
- **Geen externe diensten:** Draait volledig zelfstandig zonder Firebase, Google-login of externe clouddiensten.
- **Gescheiden accounts:** Elk account is beveiligd met een eigen wachtwoord (scrypt) en krijgt een eigen, afzonderlijk SQLite-databasebestand (`<account-id>.db`), zodat accounts elkaars gegevens niet kunnen zien.
- **Eenvoudige back-up & overzetting:** Ondersteunt JSON- en Excel-export/import.

### Installatie (Docker / TrueNAS SCALE)

Er wordt automatisch een multi-arch (`linux/amd64`, `linux/arm64`) Docker-image gepubliceerd op GitHub Container Registry:
```
ghcr.io/francojohan/management-financien:latest
```

> **Let op bij een privé-package:** Als het GHCR-package niet op **Public** staat, log dan eerst in op je NAS/server met een GitHub Personal Access Token (`read:packages` scope):
> ```bash
> sudo docker login ghcr.io -u <JOUW_GITHUB_GEBRUIKERSNAAM>
> ```

#### Optie 1: TrueNAS SCALE (Install via YAML)
Ga naar **Apps → Discover Apps → ⋮ → Install via YAML**, geef de app de naam `vermogenbeheer` en plak onderstaande configuratie (pas `/mnt/Main/appdata/vermogenbeheerdata` aan naar jouw dataset-pad):

```yaml
services:
  vermogenbeheer:
    image: ghcr.io/francojohan/management-financien:latest
    container_name: vermogenbeheer
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - PORT=3000
      - DATA_DIR=/app/data
    volumes:
      - /mnt/Main/appdata/vermogenbeheerdata:/app/data
```

*(De container draait als gebruiker `node` met UID/GID `1000`. Zorg dat je dataset/map schrijfbaar is voor UID/GID `1000`.)*

#### Optie 2: Docker Compose
```bash
docker compose up -d
```
Alle gegevens worden opgeslagen in `./data`.

#### Optie 3: Docker CLI (Bash)
```bash
mkdir -p /pad/naar/data/accounts
chown -R 1000:1000 /pad/naar/data

docker run -d \
  --name vermogenbeheer \
  --restart unless-stopped \
  -p 3000:3000 \
  -e NODE_ENV=production \
  -e PORT=3000 \
  -e DATA_DIR=/app/data \
  -v /pad/naar/data:/app/data \
  ghcr.io/francojohan/management-financien:latest
```

Open daarna `http://<NAS-IP>:3000` in je browser om je eerste account aan te maken.
