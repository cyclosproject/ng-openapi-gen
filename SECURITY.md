# Security Policy

## Supported Versions

Only the latest released version of `ng-openapi-gen` receives security fixes. Older versions are generally not supported. Check npm or GitHub Releases for the current version.

Security fixes are documented in the repository's GitHub Security Advisories when practical.

## Reporting a Vulnerability

Do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.

Use GitHub private vulnerability reporting:

1. Open the repository's [Security tab](https://github.com/cyclosproject/ng-openapi-gen/security).
2. Click **Report a vulnerability**.
3. Describe the issue privately.

Please include:

- the affected `ng-openapi-gen` version;
- a minimal OpenAPI specification or reproduction steps;
- the generated output or behavior that demonstrates the issue;
- the expected impact;
- any suggested fix or mitigation.

Remove secrets, credentials, and confidential API data before submitting a report.

## What to Expect

This project is maintained on a volunteer basis. Reports are reviewed during periodic maintenance sessions, which may be several weeks or months apart. Replies can therefore be delayed. If a report is especially urgent, explain why in the report.

Confirmed vulnerabilities will be fixed on a best-effort basis. When practical, the fix is released with a GitHub Security Advisory, and a CVE is requested through GitHub. Disclosure timing is coordinated with the reporter; there is no fixed deadline.

Reporters are credited in the advisory unless they request otherwise. GitHub sends a credit invitation, which the reporter must accept for their username to appear publicly.

This project does not offer a paid bug bounty program.

## Scope

In scope:

- vulnerabilities in the generator, templates, or published package;
- unsafe generated output caused by processing an OpenAPI document;
- issues that expose users' data, development environments, CI systems, or generated applications through generated code.

Out of scope:

- vulnerabilities in applications using a generated client, unless caused by generated code;
- vulnerabilities in Angular, RxJS, or other upstream dependencies;
- ordinary generation errors caused by invalid OpenAPI input.
