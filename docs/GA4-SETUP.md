# Google Analytics (GA4) in RankLens: the owner's setup, click by click

Written 2026-10-21 for Kalraj and the team. The plan is `docs/GA4-PLAN.md`. Nothing here spends money: Google's Analytics APIs are free.
Search Console keeps working whatever you do on this page. Only Kalraj connects Google and each client's property; Claude never does it on its own.

There are five jobs. Jobs 1 and 2 are once. Jobs 3 to 5 are once per client.

---

## 1. Google Cloud, once: switch on two APIs and add the permission

Use the Google Cloud project that holds the OAuth client RankLens already logs in with (the one whose Client ID you pasted for Search Console).
If you are not sure which, the number at the start of the Client ID (`123456789012-….apps.googleusercontent.com`) is that project's number.

1. Open <https://console.cloud.google.com/> and sign in with the same Google account that made the OAuth client.
2. At the top left, click the project name, and in the list pick the project that holds the OAuth client (search by the number if there are many).
3. **Enable the Data API.** In the left menu click **APIs & Services**, then **Library**. In the search box type `Google Analytics Data API`.
   Click the result called **Google Analytics Data API**, then the blue **Enable** button. Wait for the page that says **API enabled**.
4. **Enable the Admin API.** Back to **Library**, search `Google Analytics Admin API`, click it, click **Enable**.
   (Both are needed. The Data API reads the numbers; the Admin API lists the properties and their key events.)
5. **Add the permission.** In the left menu click **APIs & Services**, then **OAuth consent screen**
   (in newer Google Cloud: **Google Auth Platform**, then **Data Access**).
   - Click **Add or remove scopes** (newer: **Add or remove scopes** at the top of Data Access).
   - In the filter box type `analytics.readonly`. Tick the row **`…/auth/analytics.readonly`** ("See and download your Google Analytics data").
   - Scroll down, click **Update**, then **Save** at the bottom of the page.
6. **Publishing status.** On the same screen, look at **Publishing status**.
   - **In production:** nothing more to do.
   - **Testing:** Google makes the login expire every 7 days, and you would reconnect weekly. Click **Publish app** and confirm.
     Because the Analytics permission is a "sensitive" one, Google shows an unverified-app warning when you connect: that is normal for
     your own tool. On the Google screen click **Advanced**, then **Go to (app name) (unsafe)**. Only you and the team will ever see it.
   - Under **Test users** (only when it stays in Testing): make sure the Google account you will connect is listed.

Check: **APIs & Services → Enabled APIs & services** lists both **Google Analytics Data API** and **Google Analytics Admin API**.

## 2. Reconnect Google in RankLens, once

This is what lets the login carry the new permission. (The old login only had Search Console.)

1. Open RankLens, **Imports**, the **Search Console** tab.
2. Scroll to the **Google Analytics** card (under the Search Console card). It says **Analytics permission not granted**.
3. Click **Reconnect Google**. A Google tab opens.
4. Pick the Google account to connect (the same one as before is fine). Google shows the permissions with a tick-box each:
   **See and download your Google Search Console data** and **See and download your Google Analytics data**.
   **Leave both ticked**, click **Continue**.
5. The tab says it is done. Back in RankLens the card turns green: **Analytics permission granted.**

If you untick Analytics by mistake: nothing breaks. Search Console works as before, and the card keeps saying **Analytics permission not granted**. Press **Reconnect Google** again.

## 3. For each client, once: give the connected Google account Viewer access

The account you connected in step 2 must be able to see each client's property.

1. Open <https://analytics.google.com/> signed in as someone who is an **Administrator** of the client's Analytics account.
2. Bottom left, click **Admin** (the gear).
3. In the middle column (**Property settings**), click **Property access management**.
4. Top right, click the blue **+**, then **Add users**.
5. In **Email addresses** type the Google account you connected in RankLens.
6. Under **Direct roles and data restrictions** choose **Viewer**. Untick **Notify new users by email** if you don't want the email.
7. Click **Add**.

Without this, RankLens says: *The connected Google login can't see this property. Ask for Viewer access.* The Imports card lists the clients that still need it
(their Connect list is empty until the property shows up; press **Refresh properties**).

## 4. For each client, once: connect its property (Kalraj)

1. **Imports**, **Search Console** tab, the **Google Analytics** card. Find the client's row.
2. Click **Connect**. The property whose website address matches the client's domain is already chosen for you; if not, pick it.
3. Click **Check it**. RankLens shows the property's name, its time zone, its key events and how far back its history goes, and warns you if the site on it is not the client's.
4. Click **Yes, connect (client)**.
5. The row says **Connected: fetching starts shortly**, then **Fetching…**. The server fetches all of the property's history the first time (newest days first, so numbers show up quickly),
   then every six hours. You don't need to press anything.

Claude can do step 4 too, but only after you say yes in the chat: it shows you the same check first.

## 5. For each client: tell Analytics what a lead is (Kalraj, team)

A lead is a call, a form, a booking: something GA4 records as an event.

**In Google Analytics (team):** mark those events as **key events**, or RankLens shows visits but no leads (the row says so).
1. Open the client's property, click **Admin**, then under **Data display** click **Events**.
2. In the table, find the event for a phone-number click (often `click_call`), a form send (`form_submit` or `generate_lead`), a quote or booking click.
   If it is missing, the site's tag manager is not sending it yet: ask whoever built the site.
3. In the **Mark as key event** column, switch the star on for each one that is a lead.

**In RankLens (Kalraj):** on the client's row click **What counts as a lead**.
- **The property's key events** (the default): follows whatever is marked in Google Analytics.
- **Only the events I tick:** tick the events you count. Click **See the effect** (it shows how many leads the last 90 days would be) then **Save**. Every past number follows the choice.

**Business Profile link (team):** tag each client's Business Profile website link with `?utm_source=GBP&utm_medium=organic` so its visits show as *Business Profile* and not as Google search.

---

## How to check it worked

1. **The card.** The client's row says **Up to date** and **Stored 12 Jan 2026 – 20 Oct 2026 (282 days)** (the start is when the property began collecting).
   **Days still to fetch** counts down during the first fetch (it can take a few hours for a big property; Google allows a limited amount a day, and the server pauses and resumes by itself).
2. **Three sample days.** Pick three days in the last month. In Google Analytics open **Reports → Acquisition → Traffic acquisition**, set the date range to one day,
   and note **Sessions**. In RankLens, ask Claude: *"ga4_summary for (client) from 2026-10-10 to 2026-10-10"* and compare **visits**. They should agree within 1%.
   Both use the property's own days (its time zone, shown on the card), not Pacific time.
3. **The last 3 days move.** Google keeps revising the most recent days for about three days, so the newest days can differ slightly from what GA4 shows a day later; RankLens re-fetches them every pass.
4. **Backups.** Imports → Backups: the newest set lists `ga4.sqlite`.
5. **Claude.** Ask: *"ga4_status"*. It lists each client's state (`ok`, `fetching`, `error`, `not connected`).

## If something is wrong

| What you see | What it means | What to do |
|---|---|---|
| **Analytics permission not granted** | Google was connected without the Analytics tick | **Reconnect Google**, leave both ticked |
| *Google Analytics … is not switched on in the Google Cloud project* | Step 1 (an API is not enabled) | Enable both APIs (step 1.3 and 1.4), wait a minute |
| *The connected Google login can't see this property* | The account has no Viewer access | Step 3 for that client |
| The property is not in the list | Same, or the list is cached | Step 3, then **Refresh properties** |
| *Google says the login has expired* | The Google login ran out (the app is still in Testing, or it was revoked) | Step 1.6 (Publish app), then **Reconnect Google** |
| *Google's daily limit for this property is nearly used* | A big first fetch used most of the day's allowance | Nothing: it resumes tomorrow by itself |
| **Needs a look** with an error line | The last fetch failed | The line says why; the server retries every six hours, or press **Refresh** |
| Visits but **no leads** | The property has no key events and you ticked none | Step 5 |
| *Another site sends 12% of the visits* (an alert) | A booking page, staging copy or spam reports into this property | Check the tag on that site; filter it out in Google Analytics if unwanted |
