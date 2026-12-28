# ডিসকাউন্ট লিমিট, Discount Amount আর কার্ট SL: কাজের প্ল্যান

চার জায়গায় লাগবে: Create Retail Sale, Create Wholesale, Create Retail Sale Order আর Create Wholesale Order। অর্ডারের ফর্ম দুটো আলাদা কিছু না, `CreateRetailSalesForm` আর `CreateWholeSalesForm`-কেই `orderMode` দিয়ে আবার ব্যবহার করে। তাই **ফর্ম বদলাতে হবে মাত্র দুটো, সার্ভারে একটা কন্ট্রোলার।**

---

## ১. চূড়ান্ত নিয়ম (ক্লায়েন্টের সাথে মিলিয়ে)

ডিসকাউন্ট দুই রকমের, আর দুই রকমের নিয়ম আলাদা।

### ক) প্রোডাক্টের নিজের ডিসকাউন্ট: আগের মতোই থাকবে, কিছু বদলাবে না

- প্রোডাক্ট বা ভ্যারিয়েন্টে দোকান আগে থেকেই ডিসকাউন্ট সেট করে রাখলে, সেটা লাইনে বসে আর লক থাকে।
- এমন একটা প্রোডাক্টও কার্টে থাকলে **Overall % আর Less দুটোই disable** থাকবে।
- এই ডিসকাউন্ট সেলারের লিমিটে **গোনা হবে না**।

### খ) কার্টে প্রোডাক্টের নিজের ডিসকাউন্ট না থাকলে: নতুন নিয়ম

| সেলার যা দিল | Item discount % (লাইনে) | Overall % | Less |
|---|---|---|---|
| কিছু না | খোলা | খোলা | খোলা |
| কোনো লাইনে Item % | খোলা | **disable** | খোলা |
| Overall % | **disable** | খোলা | খোলা |
| শুধু Less | খোলা | খোলা | খোলা |

মানে দুটো % ফিল্ডের মধ্যে একটা, আর Less সবসময় খোলা।

**লিমিট:** তিনটা মিলে সেলারের discount limit পার হতে পারবে না।

```
Item টাকা     = সেলারের টাইপ করা প্রতিটা লাইনের ডিসকাউন্ট, টাকায় যোগ
Overall টাকা  = (লাইনের নেট যোগফল) × Overall% / 100
Less টাকা     = যা লেখা হয়েছে

মোট %         = (Item টাকা + Overall টাকা + Less টাকা) ÷ মোট দাম (rate × qty যোগ) × 100
মোট % > limit → সেল আটকাবে
```

- limit 0 মানে কোনো সীমা নেই (আগের মতো)।
- লিস্টেড কাস্টমারের `regularDiscountPercent` থাকলে সীমা হবে `max(সেলারের limit, কাস্টমারের regular %)`। এটাও আগের মতো।

উদাহরণ: limit 10%, বিল ১০,০০০ টাকা।

| দিল | হিসাব | ফল |
|---|---|---|
| Item 6% + Less ৪০০ | ৬০০ + ৪০০ = ১,০০০ = 10% | ✅ |
| Item 6% + Less ৫০০ | ৬০০ + ৫০০ = ১,১০০ = 11% | ❌ |
| Overall 8% + Less ৩০০ | ৮০০ + ৩০০ = ১,১০০ = 11% | ❌ |
| কোনো লাইনে Item 20% | ২০% | ❌ (এখন এটা আটকায় না, এই ফাঁকটা বন্ধ হবে) |

---

## ২. এখনকার কোড থেকে কী বদলাবে (analysis)

| জায়গা | এখন | নতুন |
|---|---|---|
| ফর্ম, `hasItemDiscount` (Retail `:603`, Wholesale `:584`) | প্রোডাক্টের ডিসকাউন্ট আর সেলারের টাইপ করা ডিসকাউন্টকে একসাথে ধরে, তারপর Overall আর Less দুটোই লক করে | দুই ভাগ হবে: `hasCatalogueDiscount` হলে Overall + Less লক, `hasSellerItemDiscount` হলে শুধু Overall লক |
| ফর্ম, `discountLocked` / `lessTakaLocked` (`:610`) | Overall আর Less একে অপরকে লক করে | Overall লক হবে Item % বা catalogue থাকলে। Less লক হবে শুধু catalogue থাকলে। |
| ফর্ম, clear effect (`:618`) | Item discount এলে Overall আর Less দুটোই মুছে দেয়। Overall আর Less একসাথে থাকলে Less মুছে দেয়। | catalogue এলে দুটোই মুছবে (আগের মতো)। সেলারের Item % এলে শুধু Overall মুছবে। Less আর মুছবে না। |
| ফর্ম, লাইনের DIS. ইনপুট | সবসময় খোলা (catalogue লাইন বাদে) | Overall %-এ ভ্যালু থাকলে disable |
| ফর্ম, লিমিট (`:650`) | শুধু Overall + Less গোনে | সেলারের Item টাকা + Overall + Less |
| সার্ভার, `enforceSingleDiscount` (`sales.controller.js:108`) | তিনটার যেকোনো দুটো একসাথে এলে 400 | catalogue লাইন থাকলে Overall বা Less এলে 400। সেলারের Item % আর Overall একসাথে এলে 400। Less-এর সাথে বাকি যেকোনোটা চলবে। |
| সার্ভার, `enforceDiscountLimit` (`:56`) | শুধু Overall + Less | সেলারের Item টাকা + Overall + Less |

### সার্ভারের একটা সমস্যা: কোন লাইনের ডিসকাউন্ট catalogue-এর?

রিকোয়েস্টে শুধু `discount` আর `discountType` আসে। ডিসকাউন্টটা দোকানের দেওয়া নাকি সেলারের টাইপ করা, সার্ভার সেটা জানে না। ফর্ম নিজে থেকে বললে সেটা বিশ্বাস করা যাবে না, কারণ কেউ API কল করে সেলারের 30% ডিসকাউন্টকে "catalogue" বলে চালিয়ে দিতে পারে।

**সমাধান:** সার্ভার নিজে ক্যাটালগ দেখবে, ঠিক যেভাবে `stampPurchasePrices` (`backend/src/utils/saleCost.util.js`) দেখে।

- লাইনের প্রোডাক্ট বা ভ্যারিয়েন্টে active `Discount` থাকলে, আর লাইনের ডিসকাউন্ট ঠিক সেটার সমান হলে (একই type আর value), তবেই সেটা catalogue লাইন।
- বাকি সব লাইন সেলারের, তাই লিমিটে গোনা হবে।
- সেভের সময় লাইনে `discountSource: "catalogue" | "seller"` স্ট্যাম্প হবে। এডিটে পুরোনো লাইন প্রথম স্ট্যাম্পটাই রাখবে, যাতে পরে ক্যাটালগের ডিসকাউন্ট বদলালেও পুরোনো সেল এডিট করতে গিয়ে আটকে না যায়।
- পুরোনো সেলের লাইনে স্ট্যাম্প নেই। সেগুলোতে এডিটের সময় এখনকার ক্যাটালগ দেখে ঠিক করা হবে।

### প্রফিটে কোনো প্রভাব নেই

প্রফিটের ফর্মুলা (`saleProfit.util.js`) আগে থেকেই তিনটা ফিল্ড বাদ দেয়। তাই % আর Less একসাথে থাকলেও হিসাব ঠিক আসবে। রিটার্নের রিফান্ডও (`computeReturnAmounts`) Less-এর ভাগ আগে থেকেই ধরে। শুধু `.claude/rules/profit-calculation.md`-এর "Discount: one level per invoice" অংশ নতুন নিয়মে লিখতে হবে।

---

## ৩. Sprint ভাগ

### Sprint 1: সার্ভার
1. `saleCost.util.js`-এ `stampDiscountSource()` ফাংশন। প্রোডাক্ট বা ভ্যারিয়েন্টের `discount` populate করে catalogue বা seller ঠিক করবে।
2. `sale.model`-এর `searchItem`-এ `discountSource` ফিল্ড যোগ।
3. `enforceSingleDiscount` নতুন নিয়মে।
4. `enforceDiscountLimit`-এ সেলারের Item টাকা যোগ।
5. ক্রমটা এমন হবে: আগে stamp, তারপর দুটো চেক। এটা create (`:547`) আর edit (`:1255`), দুই জায়গাতেই। এখন চেকটা হয় stamp-এর আগে, তাই চেক দুটো transaction-এর ভেতরে stamp-এর পরে সরাতে হবে।
6. টেস্ট (`sales.routes.test.js`):
   - Overall + Less → 200
   - Item % + Overall → 400
   - catalogue লাইন + Less → 400
   - Item 6% + Less 5% (limit 10) → 403
   - Item 6% + Less 4% (limit 10) → 200
   - catalogue 20% (limit 10) → 200
   - API দিয়ে catalogue লাইনের ডিসকাউন্ট বাড়ালে সেটা seller গণ্য হবে, তাই 403
   - Overall + Less-এর সেলে প্রফিট ঠিক আসে (`customerInvoiceProfit.test.js`)

### Sprint 2: ফর্মের লজিক
1. দুটো ফর্মে একই লজিক কপি করা আছে। একটা shared hook `useSaleDiscount` (`dashbaord/src/hooks/`) বানাব। এতে থাকবে lock state, Item টাকা, মোট %, Discount Amount আর লিমিট চেক।
2. `hasItemDiscount`-কে দুই ভাগ, তারপর lock আর clear effect উপরের টেবিল মতো।
3. লাইনের DIS. ইনপুট Overall %-এ ভ্যালু থাকলে disable।
4. লিমিট:
   - ইনপুটে টাইপ করার সময় বাকি দুটো ফিল্ড মিলিয়ে যতটুকু জায়গা বাকি, তার বেশি লেখা যাবে না।
   - লিমিট পার হলে লাল লেখা দেখাবে আর Save বন্ধ থাকবে (এখনকার `isDiscountLimitExceeded`-এর মতো)।

### Sprint 3: Discount Amount ফিল্ড
- Discount % ফিল্ডের ঠিক নিচে একটা read-only ফিল্ড, নাম **Discount Amount**।
- মান = Item টাকা (catalogue আর সেলার দুটোই) + Overall টাকা + Less টাকা। মানে বিলে মোট কত টাকা ছাড় গেল।
- এটা শুধু দেখানোর জন্য, DB-তে সেভ হবে না। সার্ভার নিজে হিসাব করে।

### Sprint 4: কার্ট আর প্রিন্টে SL নম্বর
- কার্ট টেবিলে BARCODE কলামের আগে **SL** কলাম: 1, 2, 3…
- প্রিন্ট:
  - `SalesInvoicePrint` আর `SalesChallanPrint`-এ `#` কলাম আগে থেকেই আছে।
  - `SalesReceiptPrint` (POS রিসিট)-এ নেই, সেখানে যোগ করব।

### প্রতিটা sprint-এর পর gate
- backend টেস্ট সব পাস করতে হবে।
- dashboard-এ `tsc` পাস করতে হবে।
- ব্রাউজারে চারটা ফর্মে হাতে চেক: catalogue প্রোডাক্ট, সেলারের Item %, Overall + Less, লিমিট পার হওয়া, Discount Amount আর SL।

---

## ৪. যা ধরে নিয়েছি (ভুল হলে বলবেন)

1. কার্টে catalogue প্রোডাক্ট থাকলেও অন্য লাইনে সেলার নিজে Item % দিতে পারবে (এখনও পারে)। সেটা লিমিটে গোনা হবে, catalogue লাইনটা হবে না।
2. মোট % মাপা হবে পুরো বিলের মোট দামের উপর, catalogue লাইনসহ।
3. লাইনের ডিসকাউন্ট টাকায় দিলেও (amount type) সেটা টাকা হিসেবেই যোগ হবে।
4. কাস্টমারের regular discount-এর নিয়ম আগের মতো থাকবে।
5. SL তিনটা প্রিন্টেই থাকবে।
