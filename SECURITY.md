# Security Policy

MARSIGHT takes security, secret hygiene, and safe handling of external planetary data services seriously.

## Supported Versions

Only the latest code on the `main` branch and its active hosted deployment are maintained for security fixes.

| Version / Branch | Supported |
| :--- | :--- |
| `main` (latest) | Yes |
| Older commits / archived branches | No |

## Reporting a Vulnerability

**Please do not disclose security vulnerabilities, credentials, or exploit payloads in public Issues, Pull Requests, or Discussions.**

### Preferred reporting route

1. Check the repository's **Security** tab on GitHub for **Report a vulnerability** (GitHub Private Vulnerability Reporting).
   *(Note: whether Private Vulnerability Reporting is currently enabled in GitHub Settings has not been independently verified from this document.)*
2. If Private Vulnerability Reporting is unavailable, open a minimal, non-sensitive notice asking for a private contact channel — or reach out privately via the repository owner's GitHub profile (`https://github.com/lokeshLmp`) — **without** including secrets, tokens, or reproduction payloads.

No dedicated security email alias, bug bounty program, or guaranteed response-time SLA is currently offered for this independent open-source project.

## What to Include in a Report

To help diagnose the issue quickly and safely, include:

- A concise description of the vulnerability and potential impact
- Affected component, endpoint, or file path (without exposing secrets)
- Minimal reproduction steps using a local environment when possible
- Suggested mitigation or patch ideas, if you have them

## What Qualifies as a Security Vulnerability

Examples include:

- Exposed credentials, tokens, or unintended secret leaks
- Server-Side Request Forgery (SSRF), injection, XSS, path traversal, or unsafe file/raster handling
- Bypassing CORS, CSP, rate limiting, request-body limits, or trusted-proxy controls
- Vulnerabilities enabling unintended paid AI provider requests when `MARSIGHT_CLAUDE_ENABLED=false`
- Supply-chain or dependency vulnerabilities with concrete impact on MARSIGHT

## Responsible Disclosure Expectations

- Do **not** exploit vulnerabilities against the hosted production deployment (`marsight-platform-web.onrender.com` / `marsight-platform-api.onrender.com`).
- Do **not** perform automated denial-of-service testing, credential stuffing, or scanning against live upstream services (NASA Mars Trek, USGS Astrogeology).
- Do **not** access, copy, modify, or publish secrets or data belonging to others.
- Give the maintainer reasonable time to investigate and address the report before any public disclosure.

## Scope Exclusions

The following are generally out of scope unless paired with a concrete exploit:

- Expected scientific data caveats (e.g., `raster.status: "unconfigured"` when `MARSIGHT_DTM_PATH` is unset, or truncated STAC responses)
- Free-tier hosting cold-start latency
- Missing optional third-party headers on external NASA/USGS tile servers outside MARSIGHT's control
