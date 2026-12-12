---
title: User Service
type: service
status: stable
version: 1.2.0
owner: platform-team
tags: [backend, auth]
---

# User Service

Owns user identities and profile data.

## Interfaces

| Name | Kind | Description |
| --- | --- | --- |
| `GET /users/:id` | REST | Fetch a profile |
| `user.created` | Event | Emitted on signup |

## Dependencies

- Postgres (`users` schema)
- Auth Gateway
