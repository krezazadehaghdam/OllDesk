# OllDesk

**A local-first Ollama Desktop alternative for Windows and Linux Desktops.**

OllDesk provides a browser-based interface for working with locally hosted language models through [Ollama](https://ollama.com), with an optional OpenAI API provider. It combines chat history, conversation organization, model controls, system monitoring, and Persian/English interface support in one lightweight application.

OllDesk runs on **Linux and Windows**. The application is served locally and opened in a modern web browser; it does not require Node.js or a separate frontend build step.

> **Project status:** OllDesk is under active development. Some advanced capabilities are implemented, while others are currently experimental, partial, or planned. The feature status below intentionally distinguishes these categories.

## Screenshots

### Main workspace

![OllDesk main workspace](OllDesk/assets/olldesk-overview.png)

### Login page

![OllDesk conversation view](OllDesk/assets/olldesk-chat.png)

### Also a user can reset their password

![OllDesk workspace navigation and system overview](OllDesk/assets/olldesk-workspace-and-system.png)

## Highlights

- Chat with local Ollama models.
- Optional OpenAI API integration.
- Conversation history, search, groups, branching, and HTML export.
- Multiple Ollama connection profiles and endpoint selection.
- Model discovery and model-management actions supported by the configured Ollama server.
- Per-conversation system prompt and generation settings.
- File attachments and attachment management.
- CPU, memory, and disk usage monitoring.
- Persian and English interface with RTL/LTR layout support.
- Light and dark themes, responsive layout, and adjustable UI zoom.
- Local user authentication and password management.

## Feature status

| Area | Capability | Status |
|---|---|---|
| Chat | Ollama chat | Implemented |
| Chat | OpenAI API provider | Implemented (API key required) |
| Chat | Conversation history and groups | Implemented |
| Chat | Search previous conversations | Implemented (text search) |
| Chat | Conversation branching and HTML export | Implemented |
| Chat | Per-conversation system prompt | Implemented |
| Models | List and refresh Ollama models | Implemented |
| Models | Pull, delete, inspect, unload and pin actions | Available through model-management integration; depends on Ollama server support |
| Models | Multiple Ollama endpoints/profiles, including LAN endpoints | Implemented; network reachability and server configuration are required |
| Models | Detailed hardware-aware model scheduling and cross-GPU VRAM accounting | Partial / platform-dependent |
| Monitoring | CPU, RAM and disk metrics | Implemented |
| Monitoring | Per-model VRAM and detailed performance telemetry | Partial / depends on provider and hardware tooling |
| Files | Upload and remove supported attachments | Implemented |
| Knowledge | Full document ingestion, vector database, RAG and page-level citations | Planned / not a complete production feature yet |
| Multimedia | Vision input | Depends on the selected model and provider; partial |
| Multimedia | Real-time voice, STT and TTS | Planned |
| Research | Web search and deep research with source verification | Planned |

## Requirements

- **Windows 10/11** or a modern Linux distribution.
- Python **3.10 or newer** (Python 3.11+ recommended).
- Ollama installed and running for local-model usage.
- At least one model pulled in Ollama, for example `ollama pull llama3.2`.
- A modern browser such as Firefox, Chrome, or Edge.
- Internet access is only needed to install Python packages, download Ollama/models, or use online providers. With Ollama and its models already installed, local chat can run without an external AI API.

OpenAI support is optional and requires a valid API key. OllDesk does not provide an OpenAI subscription or API credits.

## Installation and execution

### 1. Get the source code

Clone the repository:

```bash
git clone https://github.com/<YOUR-USERNAME>/OllDesk.git
cd OllDesk
```

Alternatively, download the repository as a ZIP and extract it.

### 2. Create a Python virtual environment

**Linux:**

```bash
python3 -m venv .venv
source .venv/bin/activate
```

**Windows PowerShell:**

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

If PowerShell blocks activation, use Command Prompt instead:

```bat
.venv\Scripts\activate.bat
```

### 3. Install dependencies

Run this command on both platforms:

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### 4. Configure the application

Copy the example environment file.

**Linux:**

```bash
cp .env.example .env
```

**Windows PowerShell:**

```powershell
Copy-Item .env.example .env
```

Edit `.env` and set a long, random secret key:

```dotenv
OLL_DESK_SECRET_KEY=replace-this-with-a-long-random-secret
OLL_DESK_HOST=127.0.0.1
OLL_DESK_PORT=3000
OLL_DESK_MAX_UPLOAD_MB=50
OLLAMA_DEFAULT_URL=http://127.0.0.1:11434
```

Keep the default host (`127.0.0.1`) if the application should only be accessible from the same computer.

### 5. Create the first user

```bash
python create_user.py
```

Follow the prompts to create the local OllDesk account.

### 6. Start OllDesk

```bash
python run.py
```

Open the following address in your browser:

**http://127.0.0.1:3000**

To stop the application, press `Ctrl+C` in the terminal.

## Configure Ollama

Make sure Ollama is running and its API is reachable at the configured address. The default endpoint is:

```text
http://127.0.0.1:11434
```

For example, download a model with:

```bash
ollama pull llama3.2
```

Then refresh the model list in OllDesk and select the downloaded model.

### Connecting to another Ollama server

OllDesk can use a separately configured Ollama endpoint, including a server on a trusted LAN. Configure the Ollama server to listen on an address reachable from the OllDesk host, then add its URL as a connection profile in the application.

**Security warning:** Do not expose the Ollama API directly to the public internet. Restrict access with a firewall and, where appropriate, a VPN or authenticated reverse proxy. Only connect to endpoints you trust.

## OpenAI provider (optional)

The OpenAI provider requires an API key and may incur usage charges. Configure the key using the provider settings/environment mechanism supported by your checkout. Do not commit API keys, `.env`, or other secrets to Git.

## Data and backups

OllDesk stores local application data in the project directory. Before upgrading or moving the application, back up at least:

- `data/olldesk.db` — conversations and related application data.
- `users.json` — local user credentials (hashed passwords).
- `.env` — local configuration and secret key.
- `uploads/` — uploaded attachments.

Do not publish these files in a public repository. Keep the repository's `.gitignore` enabled and verify that no database, user file, API key, or uploaded document is staged for commit.

## Security notes

OllDesk is intended as a local-first application. The default configuration binds to `127.0.0.1`, which limits access to the local machine. Before making it available to other computers:

- Put it behind a properly configured HTTPS reverse proxy.
- Restrict network access with firewall rules or a VPN.
- Use a strong application secret and unique user passwords.
- Protect API keys and environment files; never commit secrets.
- Review upload limits and permitted file types.
- Do not expose an unauthenticated Ollama endpoint to untrusted networks.

The built-in Flask development server is suitable for local use and testing, not as a hardened public production deployment.

## Technology stack

- Python
- Flask
- SQLite
- Ollama HTTP API
- OpenAI API (optional)
- HTML, CSS and JavaScript
- `psutil` for host resource metrics

## Troubleshooting

**OllDesk cannot connect to Ollama**

- Confirm that Ollama is running.
- Check the endpoint URL and port (`11434` by default).
- Try `ollama list` in a terminal.
- For a remote server, verify routing, firewall rules, and the Ollama listen address.

**Port 3000 is already in use**

Change `OLL_DESK_PORT` in `.env`, restart OllDesk, and open the new local URL.

**PowerShell does not allow virtual-environment activation**

Use `cmd.exe` and run `.venv\Scripts\activate.bat`, or follow your organization's PowerShell execution policy.

## Contributing

Issues and pull requests are welcome. When reporting a bug, include your operating system, Python version, OllDesk version, provider type, and relevant sanitized logs. Never include passwords, API keys, private prompts, or confidential conversation data.

## License

---
