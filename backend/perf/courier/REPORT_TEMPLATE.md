# Courier load test report

Started {{startedAt}}, ran {{durationSec}} s against the local perf stack and the Steadfast stub (no real Steadfast calls).

**{{resultLine}}**

## Verdicts

{{verdictTable}}

## Parameters

{{parameters}}

## Environment

{{environment}}

## Details

### Per-key request rate (NFR-8)

{{keyRateDetail}}

### Poll lag (NFR-5)

{{pollDetail}}

### Scheduler query plans

{{explainDetail}}

### Bulk batches (NFR-3, NFR-1)

{{batchDetail}}

### Webhooks (NFR-17)

{{webhookDetail}}

### Shipment list (NFR-2)

{{listDetail}}

### Chaos

{{chaosDetail}}
