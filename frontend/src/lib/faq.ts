export type FaqItem = { question: string; answer: string };
export type FaqGroup = { title: string; items: FaqItem[] };

// Common questions for a shop delivering inside Bangladesh. The same for every store.
export const FAQ: FaqGroup[] = [
  {
    title: "Ordering",
    items: [
      {
        question: "How do I place an order?",
        answer:
          "Add the products you want to your cart, open the cart and press Checkout. Fill in your name, phone number and address, choose a delivery option and a payment method, then press Place Order.",
      },
      {
        question: "Do I need an account to order?",
        answer:
          "No. You can check out as a guest. With an account you can see all your orders in one place and check out faster next time.",
      },
      {
        question: "Can I change or cancel my order?",
        answer:
          "Call or message us as soon as possible. We can change or cancel an order until it is handed to the courier.",
      },
      {
        question: "How do I know my order was placed?",
        answer:
          "You see a confirmation page with your invoice number right after ordering. We may also call or message you to confirm it before it is packed.",
      },
    ],
  },
  {
    title: "Payment",
    items: [
      {
        question: "Which payment methods do you accept?",
        answer:
          "Cash on delivery, and online payment by card, bKash, Nagad, Rocket or net banking through the secure SSLCommerz page.",
      },
      {
        question: "Is online payment safe?",
        answer:
          "Yes. You pay on SSLCommerz's own secure page; your card or wallet details never reach this shop.",
      },
      {
        question: "My online payment failed. What now?",
        answer:
          "No money is taken for a failed payment. Your cart is kept, so you can try again or choose cash on delivery. If money left your account, contact us with your invoice number.",
      },
    ],
  },
  {
    title: "Delivery",
    items: [
      {
        question: "How long does delivery take?",
        answer:
          "Inside Dhaka usually 1 to 3 working days, outside Dhaka 3 to 5 working days after the order is confirmed.",
      },
      {
        question: "How much is the delivery charge?",
        answer: "It depends on where the parcel goes and is shown at checkout before you place the order.",
      },
      {
        question: "How can I track my order?",
        answer: "Open the Track Order page and enter your invoice number to see where your parcel is.",
      },
    ],
  },
  {
    title: "Returns and exchanges",
    items: [
      {
        question: "Can I return or exchange a product?",
        answer:
          "Yes, within the period given in our return policy, as long as the product is unused and in its original packaging. See the Return policy page for details.",
      },
      {
        question: "What if my product arrives damaged or wrong?",
        answer:
          "Check the parcel in front of the rider and hand it back if it is damaged or not what you ordered. If you notice later, contact us right away with photos and your invoice number.",
      },
    ],
  },
];
