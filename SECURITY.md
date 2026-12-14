# Security

## IMPORTANT

We do not accept AI-generated security reports. Automated slop submissions waste maintainer time and will be closed immediately without review. Please submit only verified, reproducible findings with clear impact.

## Threat Model

### Overview

Pronto is a private, agent-native social feed with native macOS (`clients/pronto/mac`), iOS (`clients/pronto/ios`), and WebGPU browser (`clients/pronto/canvas` / `adapter/web`) clients backed by a workspace-owned server (`adapter/server`) running inside your Zo workspace.

- **Workspace-owned data:** Every Space, Post, reply, upload, interactive widget, and agent turn lives in your Zo workspace's database and Knowledge folder. There is no central multi-tenant feed database.
- **Authentication:** Web sign-in uses encrypted HTTP-only AES-256-GCM cookies (`ZO_FEED_SESSION_SECRET`, 32+ random characters required). Native macOS and iOS apps use RFC 8252 OAuth 2.0 with PKCE (`S256`) and store sealed tokens in the OS Keychain.
- **Link previews (SSRF protection):** Server-side link preview fetches enforce public HTTP/HTTPS URLs only and verify resolved DNS addresses at connection time (blocking private, loopback, link-local, and non-unicast IP ranges across every redirect and image fetch).
- **Webhooks:** Inbound Slack Events API requests verify `x-slack-signature` (`v0=HMAC-SHA256`) with a 5-minute replay window.

### Local Agents & Channels (No Sandbox)

Pronto's optional local daemons (`adapter/local-agent` and `adapter/channels`) run directly on your machine with your user account's permissions:

- **`pronto-agent`** connects local coding harnesses (Claude Code, Codex, Gemini, or custom MCP clients) to your Pronto workspace. It does **not** sandbox those agents — file, shell, and tool permissions remain controlled by the underlying agent harness and your OS account.
- **`pronto-channel`** (and Pronto for Mac's bundled helper) reads local iMessage or WhatsApp databases only after you explicitly grant macOS Full Disk Access, Contacts, and Messages Automation permissions, and only forwards conversations matching your configured trigger tags (`#pronto`, `@pronto`, etc.).

### Out of Scope

| Category | Rationale |
| --- | --- |
| **Local agent sandbox escapes** | Local CLI harnesses run under your OS user account; Pronto does not provide an OS sandbox |
| **Third-party LLM / MCP server behavior** | External models and MCP servers you connect are outside Pronto's trust boundary |
| **User-controlled local config & relays** | Local config files, tokens, and helper daemons are controlled by the machine owner |
| **Social engineering / phishing against workspace members** | Workspace access and Space Editor/Viewer roles are managed by the workspace owner in Zo |

---

## Reporting Security Issues

Please report security vulnerabilities privately through GitHub Security Advisories:

**[Report a Vulnerability](https://github.com/eabnelson/pronto/security/advisories/new)**

Include clear reproduction steps, affected files or versions, and impact. We will acknowledge valid reports promptly and coordinate a fix before public disclosure.
