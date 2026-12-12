---
title: Enterprise Semantic Model
type: model
status: draft
version: 0.1.0
owner: platform-team
tags: [security, auth, backend, governance, rbac, configuration]
---

# Enterprise Semantic Model

The canonical vocabulary for managed resources: **entities** organised into **groups**, access controlled through **RBAC**, parameterised by **configuration sets**, and classified with **tags**. All other models should reference these definitions rather than redefine them.

## Conventions

- Every object has an immutable `id` (ULID), a human-readable `key` (kebab-case, unique within its scope), `createdAt`, `updatedAt`, and `version` (integer, optimistic concurrency).
- Mutations are audited (see Audit). Deletes are soft (`deletedAt`) until retention expires.
- Names: `key` matches `[a-z0-9-]{2,63}`. Tag keys and values are case-insensitive but stored lowercase.
- Every object belongs to exactly one **tenant**; cross-tenant references are forbidden.

## Entities

An entity is any addressable, governed resource (service, table, pipeline, user, secret, ...).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | ULID | yes | Immutable identifier |
| `tenantId` | ULID | yes | Owning tenant |
| `key` | string | yes | Unique per tenant and `kind` |
| `kind` | string | yes | Entity type, e.g. `service`, `table`, `secret` |
| `displayName` | string | yes | Human label |
| `description` | string | no | Purpose, markdown |
| `lifecycle` | enum | yes | `draft`, `active`, `deprecated`, `retired` |
| `ownerGroupId` | ULID | yes | Group accountable for the entity |
| `groupIds` | ULID[] | no | Additional group memberships |
| `tags` | Tag[] | no | Classification labels |
| `configSetIds` | ULID[] | no | Attached configuration sets, ordered by precedence |
| `attributes` | map | no | Kind-specific fields, validated by the kind schema |

Invariants:

- An entity has exactly one `ownerGroupId`; the owner group must have at least one `owner` role binding.
- `lifecycle` transitions only forward: `draft` to `active` to `deprecated` to `retired`.
- Relationships between entities are typed edges: `dependsOn`, `contains`, `producesFor`, `replaces`. Cycles are rejected for `dependsOn` and `contains`.

## Groups

Groups organise entities and principals, and are the unit of ownership and access assignment.

| Field | Type | Description |
| --- | --- | --- |
| `id`, `key`, `displayName` | | Standard identity fields |
| `owner` | principal | Required resource owner: a user identity (`user:x`) or service account (`sa:x`); defaults to `sa:system` when not specified at creation |
| `parentId` | ULID | Parent group; forms a tree (max depth 8) |
| `type` | enum | `team`, `project`, `environment`, `custom` |
| `members` | Membership[] | Principals in the group (users, service accounts, external IdP groups) |

- Hierarchy: role bindings and configuration sets on a group are **inherited** by descendant groups and by entities in them, unless a child sets `inherit: false`.
- An entity may belong to many groups, but access is evaluated against the union of its groups and their ancestors.
- Membership may be static or derived from an IdP group claim (`source: idp`), in which case it is read-only.

## RBAC

Access = **principal** + **role** + **scope**, expressed as a role binding.

| Concept | Description |
| --- | --- |
| Principal | `user`, `serviceAccount`, or `group`. Groups grant to all members. |
| Permission | `resource:action`, e.g. `entity:read`, `entity:update`, `config:publish`, `rbac:bind`. Wildcards allowed only as `resource:*`. |
| Role | Named set of permissions. Built-in roles are immutable; custom roles are per tenant. |
| Scope | `tenant`, a group subtree, a single entity, or a tag selector. |
| Binding | `principal` + `roleId` + `scope` + optional `expiresAt` and `condition`. |

Built-in roles:

| Role | Permissions |
| --- | --- |
| `viewer` | `entity:read`, `group:read`, `config:read` (secrets masked) |
| `editor` | viewer plus `entity:create`, `entity:update`, `config:draft` |
| `publisher` | editor plus `config:publish`, `entity:transition` |
| `owner` | publisher plus `entity:delete`, `group:manage`, `rbac:bind` within scope |
| `auditor` | `audit:read`, `entity:read`; no write permissions |
| `admin` | All permissions at tenant scope; limited to break-glass use |

Evaluation rules:

1. Default deny.
2. Effective permissions are the union of all bindings that match the principal, its groups, and the target scope (including inherited scopes).
3. An explicit `deny` binding overrides any allow.
4. Bindings with `expiresAt` in the past are ignored.
5. Separation of duties: a principal cannot approve their own `config:publish` request.
6. Reading secret values requires `secret:reveal`, which is not in any built-in role except `admin`, and every reveal is audited.

## Configuration sets

A configuration set is a versioned, named bundle of key/value settings attachable to groups or entities.

| Field | Type | Description |
| --- | --- | --- |
| `id`, `key`, `displayName` | | Standard identity fields |
| `schemaRef` | string | Schema the values must validate against |
| `entries` | Entry[] | `name`, `value`, `valueType`, `secret` flag |
| `revision` | integer | Monotonic; each publish creates an immutable revision |
| `state` | enum | `draft`, `pending`, `published`, `archived` |
| `attachedTo` | Ref[] | Groups or entities using the set |

Resolution order (lowest to highest precedence):

1. Tenant defaults
2. Ancestor group sets, root first
3. Entity's own group sets
4. Entity-attached sets, in `configSetIds` order
5. Runtime overrides (never persisted in the set)

Rules:

- Publishing requires schema validation, a diff review, and a `publisher` approval (see separation of duties).
- Entries flagged `secret` hold references to the secret store, never plaintext values, and are masked in reads and diffs.
- Consumers pin a `revision` or follow `latest`; rollback publishes a new revision copying an older one.
- Resolution output records the source set and revision for each effective value (provenance).

## Tags

Tags are lightweight classification labels used for search, policy, and cost or compliance reporting.

| Field | Description |
| --- | --- |
| `key` | Namespaced key, e.g. `env`, `data-class`, `cost-center` |
| `value` | Optional value; a tag with no value is a plain label |
| `source` | `user`, `system`, or `policy`; system and policy tags are read-only to editors |

- A tag **policy** per tenant defines allowed keys, allowed values, and required keys per entity `kind`.
- Required keys (default): `env`, `owner-team`, `data-class` (`public`, `internal`, `confidential`, `restricted`).
- Tags drive RBAC via tag selectors (for example scope `data-class=restricted`) and configuration attachment rules.
- Tags are not inherited by default; policy may opt specific keys into inheritance from the owner group.

## Audit

Every create, update, delete, binding change, config publish, and secret reveal emits an immutable event: `actor`, `action`, `target`, `before`, `after`, `timestamp`, `requestId`, `result`. Events are append-only and retained per tenant policy (default 400 days).

## Interfaces

| Name | Kind | Description |
| --- | --- | --- |
| `/entities` | REST | CRUD, search by kind, group, tag, lifecycle |
| `/groups` | REST | CRUD, membership, hierarchy queries |
| `/roles` and `/bindings` | REST | Manage custom roles and role bindings |
| `/config-sets` | REST | Draft, validate, publish, roll back, resolve |
| `/tags` and `/tag-policies` | REST | Tag catalogue and policy management |
| `/authz/check` | REST | Evaluate `principal`, `permission`, `target` |
| `entity.changed` | Event | Emitted on entity create, update, transition |
| `config.published` | Event | Emitted when a new revision is published |
| `rbac.binding.changed` | Event | Emitted on binding create, update, expiry |

## Non-functional requirements

- Authorization checks: p99 under 20 ms; decisions cacheable for at most 30 s and invalidated on `rbac.binding.changed`.
- Config resolution is deterministic and idempotent for a given revision set.
- Tenant isolation enforced at the storage layer, not only in the API.
- TODO: confirm retention periods, SLOs, and IdP integration with security and compliance owners.

## Dependencies

- Secret model: backing store for entries flagged `secret`
- User Service model: principal identities and profiles
- TODO: identity provider (OIDC/SCIM) for group sync
- TODO: audit log sink
