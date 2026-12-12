---
title: Users Table
type: data
status: stable
version: 2.0.0
owner: platform-team
tags: [database]
---

# Users Table

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid | primary key |
| email | text | unique |
| created_at | timestamptz | default `now()` |
