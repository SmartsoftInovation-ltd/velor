const STEPS = [
  "Connect your Steadfast account with your API key and secret key, then press Test.",
  "Book parcels from Courier → Ready to ship, one order or many at once.",
  "Statuses update by themselves every 30–60 minutes, and within minutes once the webhook is set up.",
  "A returned parcel goes back into stock only when you confirm what came back.",
  "Payouts and COD are read from Steadfast every night.",
];

// A short, collapsed explainer for sellers. Native <details> keeps it keyboard
// operable (Enter / Space on the summary) with no script.
export default function CourierHelp() {
  return (
    <details className="group rounded-lg border border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-white/[0.03]">
      <summary className="cursor-pointer select-none rounded text-sm font-medium text-gray-700 outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:text-gray-200">
        How Steadfast shipping works
      </summary>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-gray-600 dark:text-gray-400">
        {STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </details>
  );
}
