# Values & Priorities Homework

An offline-capable progressive web app for daily DBT-style values practice: noticing good things, tracking value-based actions, reviewing progress, and preparing therapist/accountability summaries.

## Features

- **Today** — nightly practice prompt for 3 good things, action-step checkoffs, streaks, and missed-day recovery prompts.
- **Diary** — DBT worksheet-style daily entries: value, goal, specific action, and next step.
- **History** — searchable-style history for good things, diary entries, weekly reviews, and avoid-avoiding check-ins.
- **Values** — editable values list, chosen value, goal, and action steps.
- **Progress** — stats, calendar, weekly review, therapist/partner summary export, and avoid-avoiding check-in.
- **Settings** — challenge dates, reminder time, `.ics` calendar reminder export, JSON backup/restore, and PC data-file connection.

## Run locally

From this folder:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Deploy

This is a static site. It is currently deployed with GitHub Pages:

https://sunnyskyess420.github.io/values-homework/

Any static HTTPS host works. HTTPS is required for full PWA install/service-worker support on phones.

## Data and privacy

Entries are stored in the browser for the exact site address, or in a user-selected `.json` data file when connected on PC Chrome/Edge. Backups are exported manually as JSON/text files. Personal entries are not stored in this repository.
