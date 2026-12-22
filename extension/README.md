# FlipLedger Chrome extension

A panel next to the page. Open an eBay search, a seller's items or a product, and find the same thing on Amazon (or the
other way round), with the profit after eBay fees. What you save shows up on the Research page in FlipLedger.

## Install

1. Download this `extension` folder to your computer and keep it there: Chrome loads it from that place every time.
2. In Chrome (116 or newer), open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `extension` folder.
5. Click the puzzle piece next to the address bar and pin **FlipLedger**.

## Use it from FlipLedger

On the Research page, under **Saved products**, press **Find on Amazon**. For each product:

1. This extension reads the eBay listing and the first page of Amazon's results.
2. FlipLedger compares the photos with a small free model that runs in your browser (about 23 MB, downloaded once; no key,
   no cost, and your photos aren't uploaded). Results that are clearly something else are dropped without opening them.
3. The closest ones, eight at most, are opened one by one. A sure match is shown with its profit. When it isn't sure, the
   page asks you: **Y** yes, **N** no, **M** more photos. The other products go on meanwhile.

**Find matches by itself** does this without pressing the button: while FlipLedger is open, one product a minute at most and
20 a day. Sure matches are saved and have an undo; questions wait for you and don't hold up the rest. A robot check pauses it.
It is off until you switch it on, on each computer. Opening FlipLedger with #noauto at the end of the address leaves it out.

Otherwise nothing is saved until you press **Yes**, **Use this** or **Use the good matches**. Only FlipLedger's own address can ask
this extension for anything.

## Use the panel

1. Open eBay and click the FlipLedger button. The panel lists what is on the page: price, shipping, how many sold, and
   the most you could pay and still make your minimum.
   **Sold prices** opens what the same product really sold for. There the panel says how many sold in the last 30 days,
   for how much, and the most you could pay. Results that eBay added although they match fewer words are not counted.
2. **Their items** and **What they sold** open a seller's page. **Remember** keeps the seller in *My list*.
3. Open an eBay product and the panel looks for it on Amazon by itself, in a tab behind the page that closes again. It
   shows the best match, why it fits (barcode, brand, model number, size, pack, color, picture) and the profit. You can
   switch this off under the product.
4. On a page of results, **Find the first 10 on Amazon** does the same for each, one after the other. Press it
   again for the next 10, or tick items to choose which.
5. **Check it** opens the match next to the eBay item. **Save this match** keeps it in *My list* and fills in the Research
   page; nothing is saved there until you press Save. A product you had saved without a cost gets the match added to it.
6. Nothing found? **Open Amazon** shows the whole search, with the best match first and **Compare** on each.

A match is a guess. Look at both products yourself, above all size, color and how many are in the pack.

Amazon items can be saved and researched. They can only be listed once you have them in hand: eBay does not allow buying
from Amazon after the sale and sending it to your buyer.

## What it does and doesn't do

- It reads the eBay or Amazon page in front, while the panel is open. On other sites it sees only the title and link of
  the tab you click it on.
- By itself it opens one Amazon search for an eBay product you open. For a list it does so when you press the button: at
  most 10 at a time, a few seconds apart. If Amazon asks for a robot check, it stops and leaves that to you.
- Amazon's conditions do not allow automated reading of its pages, so use this on a small scale and at your own choice.
- The list is kept in this browser. Nothing is sent anywhere except to FlipLedger, when you press Save.
- eBay and Amazon can change their pages. If a price or title is missing or wrong, `page.js` is the file to fix.

## Changing it

- After changing files here, click the round arrow on the extension's card in `chrome://extensions`.
- `profit-core.js` and `research-core.js` are copies from `public/`: change them there, then copy them here.
- `npm test` checks the matching. `npm run test:extension` runs the whole extension in a separate Chrome on made-up pages.
