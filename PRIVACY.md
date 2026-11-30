# Privacy Policy

_Last updated: November 29, 2026_

Smart Home Controller is a personal, self-hosted dashboard for a single household. It is not a commercial service and has no users outside that household.

## What Google data it accesses

When the household's Google account authorizes it, the app requests **read-only** access to:

- **Google Calendar** (`calendar.readonly`): to show upcoming events on the home dashboard.
- **Google Tasks** (`tasks.readonly`): to show open tasks on the home dashboard.

It never creates, changes, or deletes calendar events or tasks, and it requests no other Google data.

## How the data is used and stored

- The data is fetched by a small server running on the household's own home network and is displayed only on that household's dashboard screens.
- Events and tasks are held in memory only as long as needed to display them. They are not written to a database or sent anywhere else.
- The only thing kept on disk is the OAuth refresh token. It is stored locally on that home server so the dashboard can stay connected.
- No data is sold, shared with third parties, or used for advertising, analytics, or training. There are no cookies or tracking.

The app's use of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## Revoking access

You can remove the app's access at any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions). Deleting the stored token from the home server also disconnects it.

## Contact

Questions about this policy can be raised as an issue on this repository.
