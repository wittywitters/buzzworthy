# Set up the relay

Some phones can't reach the host's computer directly, sometimes even on the same Wi-Fi. A **relay** fixes that: both sides connect to Cloudflare, and it passes the messages on. Until you set it up, the site works as before, and those phones see "Couldn't reach the host".

There are two parts, both in your own Cloudflare account:

- **A TURN key.** This is the relay itself.
- **A Worker.** This is a tiny program that hands out short-lived passwords for the relay, so the key never has to be on the public site.

You need a Cloudflare account and about 15 minutes. You don't install anything. Cloudflare moves its buttons around now and then, so a name may differ a little from what's written here.

## What it costs

Cloudflare's [pricing page](https://developers.cloudflare.com/realtime/sfu/pricing/) says the first 1,000 GB each month is free, then $0.05 per GB. Buzzworthy sends tiny messages, so a game uses a very small part of that. The Worker fits in the free Workers plan (100,000 requests a day; each host or phone that joins makes one).

Cloudflare's pages don't say whether it asks for a payment card before you can make a TURN key. If it does, and you'd rather not give one, stop there: the site keeps working without the relay.

## 1. Make the TURN key

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com), or make a free account there.
2. In the menu, open **Realtime**, then **TURN Server**.
3. Create a TURN key. Name it `buzzworthy`.
4. Cloudflare shows two values. Copy both somewhere private, like a password manager:
   - the **key ID** (it may be called Token ID)
   - the **secret** (it may be called API Token). **It's shown only once.**

Never put these two in GitHub, in the code, or in a chat.

## 2. Make the Worker

5. In the menu, open **Workers & Pages** and choose **Create application**.
6. Choose the simplest start, called something like **Create Worker** or **Hello World**. You don't need to connect GitHub.
7. Name it `buzzworthy-relay` and choose **Deploy**. It only says hello for now.

## 3. Paste the code

8. Open the Worker you just made and choose **Edit code**.
9. Delete everything in the editor.
10. Open [`worker/relay.js`](../worker/relay.js) on GitHub, press **Copy raw file** (the two squares above the code), and paste it into the editor.
11. Choose **Deploy**.

## 4. Add the two secrets

12. Go back to the Worker's page and open **Settings**.
13. Under **Variables and Secrets**, choose **Add**.
14. Set the type to **Secret**, the name to `TURN_KEY_ID`, and the value to the key ID from step 4.
15. Add another **Secret** named `TURN_KEY_API_TOKEN`, with the secret from step 4 as its value.
16. Choose **Deploy**.

The type must be **Secret**, not **Text**, so nobody can read the value later. Type the names exactly as they are here.

## 5. Tell the site about it

17. Copy the Worker's address from its page. It looks like `https://buzzworthy-relay.YOUR-NAME.workers.dev`. Keep the `https://` at the start.
18. On GitHub, open the buzzworthy repository, then **Settings** → **Secrets and variables** → **Actions** → the **Variables** tab → **New repository variable**.
19. Name it `VITE_ICE_URL`, paste the address as its value, and save. The address isn't a secret: anyone can see it in the finished site.
20. Open the **Actions** tab, choose **Check and deploy**, then **Run workflow** on `main`. Wait for the green tick, which takes a few minutes.

## 6. Check that it works

21. Open the Worker's address in a browser tab. You should see a line like `{"error":"This address only answers the Buzzworthy site."}`. That refusal is right: it means your code is running.
22. Open [the host page](https://wittywitters.github.io/buzzworthy/#/host) on a computer. Press **F12** and choose **Console**, then press **Create room** on the page.
23. Look for **Relay ready** in the console. If it starts with **No relay** instead, find the rest of the line here:

   | It says | What to do |
   | --- | --- |
   | `the relay helper replied 500` | A secret is missing or its name is misspelled. Redo part 4. |
   | `the relay helper replied 502` | Cloudflare didn't accept the key. Make a new TURN key (part 1) and replace both secrets (part 4). |
   | `Failed to fetch` (or `NetworkError`) | The address in step 19 is wrong, or the code from part 3 isn't deployed. If the site has moved away from `https://wittywitters.github.io`, change `SITE_ORIGIN` at the top of the Worker's code to its new address, with no `/` at the end. |
   | `the relay helper replied 404`, `reply makes no sense` or `Unexpected token` | The address in step 19 belongs to something else, or is missing its `https://`. |
   | `no answer in time` | Cloudflare took more than 3 seconds. Try again. |

   If neither line is there, the site was built without the address. Check the name in step 19, then do step 20 again.
24. Now the real test. Put two phones on the same Wi-Fi as the host, and join the room from both.

## Good to know

- **The passwords last 8 hours.** A host gets one when the room opens, so start a new room if you come back to one from this morning. The limit is `LIFETIME_SECONDS` in the Worker's code, and shouldn't go over 12 hours.
- **The address check has a limit.** The Worker answers only the Buzzworthy site and developers' own computers. Browsers enforce that, but a program can pretend to be the site, get a password and use your relay until it expires. Look at the usage in **Realtime** now and then.
- **To turn it off,** delete the TURN key in **Realtime** → **TURN Server**. Phones that can connect directly still can.
- **If the key gets out,** delete it, make a new one, and replace both secrets.
- **When `worker/relay.js` changes,** paste it in again (part 3). The GitHub deploy doesn't update the Worker. The secrets stay.
