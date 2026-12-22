# FlipLedger Chrome extension

A panel next to the page. Open an eBay search, a seller's items or a product, and find the same thing on Amazon (or the
other way round), with the profit after eBay fees. What you save shows up on the Research page in FlipLedger.

## Install

1. Download this `extension` folder to your computer and keep it there: Chrome loads it from that place every time.
2. In Chrome (116 or newer), open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `extension` folder.
5. Click the puzzle piece next to the address bar and pin **FlipLedger**.

## The way through it

1. **Find sellers.** Open a best seller on Amazon that is generic, not a big brand, and press **Search on eBay** at the bottom of the page.
   On eBay press **Add sellers**: that adds everyone who asks at least a tenth more than Amazon. Do this for a few products.
2. **Scan them.** Press **Competitors**, then **Scan**. It reads what each seller sold in the last 30 days, one page for each.
   **Count sales** reads eBay's sales history of each product: how many were bought in 30 days, and in all. Then ask for 3 or more.
3. **Hunt.** **Send to the hunter**, open **Product hunter** and press **Start** once. For each product it reads the eBay listing, searches Amazon
   for its whole name, compares photos, names, sizes and barcodes, and works out the profit.
4. **Price and title.** Set **Your markup %** to price from what Amazon asks ($12.99 and 80% is $23.99), or leave it at 0 to ask what the eBay
   listing asks. Each good product gets a title of its own that you can change, and so can its price.
5. **FlipLedger.** Good ones go to the Research page by themselves while FlipLedger is open. There you make drafts of them on the List page.
6. **Track.** **Tracker** follows the Amazon price and stock of what the hunter found and of what is live on eBay. Press **Check**, or let it look
   once a day while the page is open. **Store Tools** in FlipLedger shows what sold out and can set those listings to 0.

**Pages at once** (1 to 3) sets the speed of all three. **Write better titles** shows up in the hunter if your Chrome has its own AI (138 or newer,
22 GB free, and a graphics card over 4 GB or 16 GB of memory). It is free and runs on your computer. A title with a word that is in neither name is not used.

When the hunter isn't sure, it shows the closest products on Amazon next to the eBay one, always with the first two Amazon showed.
Click the right one (or press its number), or **N** for none of these. The other products go on meanwhile. **No match** keeps the closest ones too.

A start of the hunter looks up 100 products at most, a scan as many sellers as you set (200 at most), each a few seconds apart, and never both
at once. Keep the page open while it runs. A robot check stops it: answer it yourself, then go on. Nothing is lost.

You can also type searches in the hunter: one on each line, `@name` looks through one seller. It keeps the 10 best sellers of each.
FlipLedger can fill the lists and read them, but it can't start anything.

Not in here on purpose: putting listings on eBay in bulk, and ordering on Amazon for a buyer. eBay does not allow sending Amazon purchases straight to buyers, and accounts are closed for it.

Photos are compared by a small free model that runs in your browser (about 23 MB, downloaded once; no key, no cost, and your
photos aren't uploaded). It can't be loaded inside an extension, so it runs in `photos.html` on FlipLedger's address, in a hidden frame.

## Use the panel

1. Open eBay and click the FlipLedger button. The panel lists what is on the page: price, shipping, how many sold, and
   the most you could pay and still make your minimum.
   **Sold prices** opens what the same product really sold for. There the panel says how many sold in the last 30 days,
   for how much, and the most you could pay. Results that eBay added although they match fewer words are not counted.
2. **Their items** and **What they sold** open a seller's page. **Add to competitors** puts the seller in the scanner.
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

- On eBay and Amazon pages it reads the page to show its buttons. You can switch those off under *My list* in the panel. On other sites it sees only the title and link of
  the tab you click it on.
- The scanner and the hunter open pages only after you press Scan, Count sales or Start, the tracker after Check or once a day if you switch that on. The panel by itself opens one Amazon search for an eBay product you open. For a list it does so when you press the button: at
  most 10 at a time, a few seconds apart. If Amazon asks for a robot check, it stops and leaves that to you.
- Amazon's and eBay's conditions do not allow automated reading of their pages, so use this on a small scale and at your own choice.
- The list is kept in this browser. Nothing is sent anywhere except to FlipLedger, when you press Save.
- eBay and Amazon can change their pages. If a price or title is missing or wrong, `page.js` is the file to fix.

## Changing it

- After changing files here, click the round arrow on the extension's card in `chrome://extensions`.
- `profit-core.js` and `research-core.js` are copies from `public/`: change them there, then copy them here.
- `npm test` checks the matching. `npm run test:extension` runs the whole extension in a separate Chrome on made-up pages.
