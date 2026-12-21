# FlipLedger Chrome extension

A panel next to the page. Open an eBay search, a seller's items or a product, and find the same thing on Amazon (or the
other way round), with the profit after eBay fees. What you save shows up on the Research page in FlipLedger.

## Install

1. Download this `extension` folder to your computer and keep it there: Chrome loads it from that place every time.
2. In Chrome (116 or newer), open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `extension` folder.
5. Click the puzzle piece next to the address bar and pin **FlipLedger**.

## Use

1. Open eBay and click the FlipLedger button. The panel lists what is on the page: price, shipping, how many sold, and
   the most you could pay and still make your minimum.
   **Sold prices** opens what the same product really sold for. There the panel says how many sold in the last 30 days,
   for how much, and the most you could pay. Results that eBay added although they match fewer words are not counted.
2. **Their items** and **What they sold** open a seller's page. **Remember** keeps the seller in *My list*.
3. **Find on Amazon** opens the search. The panel puts the best match first and says why: barcode, brand, model number,
   size, pack, color, picture.
4. **Compare** opens that product next to the eBay item, with the profit. **Save to FlipLedger** fills in the Research
   page; nothing is saved there until you press Save.
5. To do several, tick them, click **Go through the ticked ones**, then **Next item** after each.

A match is a guess. Look at both products yourself, above all size, color and how many are in the pack.

Amazon items can be saved and researched. They can only be listed once you have them in hand: eBay does not allow buying
from Amazon after the sale and sending it to your buyer.

## What it does and doesn't do

- It reads the eBay or Amazon page in front, while the panel is open. On other sites it sees only the title and link of
  the tab you click it on.
- Every page it opens is one you clicked for. It does not go through shops by itself, and it leaves robot checks to you.
- The list is kept in this browser. Nothing is sent anywhere except to FlipLedger, when you press Save.
- eBay and Amazon can change their pages. If a price or title is missing or wrong, `page.js` is the file to fix.

## Changing it

- After changing files here, click the round arrow on the extension's card in `chrome://extensions`.
- `profit-core.js` and `research-core.js` are copies from `public/`: change them there, then copy them here.
- `npm test` checks the matching. `npm run test:extension` runs the whole extension in a separate Chrome on made-up pages.
