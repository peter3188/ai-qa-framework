<template>
  <NuxtPage />
</template>

<style>
:root {
  --bg: #f7f7f8;
  --fg: #1b1b1f;
  --muted: #55565e;
  --card: #ffffff;
  --line: #d9dae0;
  --accent: #1f5fbf;
  --good: #146c2e;
  --bad: #b3261e;
  --warn: #8a5300;
  --good-bg: #e3f4e8;
  --bad-bg: #fbe4e2;
  --warn-bg: #fdf0d9;
  --neutral-bg: #ececf0;
  font-family:
    system-ui,
    -apple-system,
    'Apple SD Gothic Neo',
    'Noto Sans KR',
    sans-serif;
  color: var(--fg);
  background: var(--bg);
  line-height: 1.5;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #121214;
    --fg: #ececf0;
    --muted: #b4b5bd;
    --card: #1c1c20;
    --line: #34353c;
    --accent: #8ab4f8;
    --good: #7fd69a;
    --bad: #ffb4ab;
    --warn: #f5c26b;
    --good-bg: #183322;
    --bad-bg: #3b1714;
    --warn-bg: #3a2a0c;
    --neutral-bg: #2a2a30;
  }
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
}
a {
  color: var(--accent);
}
code {
  font-size: 0.85em;
  overflow-wrap: anywhere;
}
.page {
  max-width: 960px;
  margin: 0 auto;
  padding: 0 16px 48px;
}
.top {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg);
  padding: 12px 0 8px;
  border-bottom: 1px solid var(--line);
}
.top h1 {
  font-size: 1.25rem;
  margin: 0 0 8px;
}
.run-picker {
  display: flex;
  gap: 8px;
  align-items: center;
}
.run-picker select {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  font: inherit;
  color: var(--fg);
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 0 8px;
}
nav {
  display: flex;
  gap: 4px;
  overflow-x: auto;
  margin-top: 8px;
}
nav a {
  flex: none;
  padding: 10px 12px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--line);
  text-decoration: none;
  font-size: 0.9rem;
}
section {
  scroll-margin-top: 150px;
  margin-top: 28px;
}
h2 {
  font-size: 1.1rem;
  margin: 0 0 12px;
}
h3 {
  font-size: 1rem;
  margin: 0 0 8px;
}
.card {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 12px;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  margin: 12px 0 0;
}
@media (min-width: 720px) {
  .metrics {
    grid-template-columns: repeat(4, 1fr);
  }
}
.metric dt {
  color: var(--muted);
  font-size: 0.85rem;
}
.metric dd {
  margin: 0;
}
.metric .value {
  font-size: 1.4rem;
  font-weight: 700;
}
.metric .delta,
.metric .target {
  font-size: 0.8rem;
  color: var(--muted);
}
.metric .delta[data-good='true'] {
  color: var(--good);
}
.metric .delta[data-good='false'] {
  color: var(--bad);
}
.metric[data-ok='false'] {
  border-color: var(--bad);
}
.run-meta,
.eval-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin: 16px 0 0;
  color: var(--muted);
}
.badge {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 600;
  white-space: nowrap;
  background: var(--neutral-bg);
  color: var(--fg);
}
.badge[data-tone='good'] {
  background: var(--good-bg);
  color: var(--good);
}
.badge[data-tone='bad'] {
  background: var(--bad-bg);
  color: var(--bad);
}
.badge[data-tone='warn'] {
  background: var(--warn-bg);
  color: var(--warn);
}
.rows {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 6px;
}
.rows li {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 2px 8px;
  align-items: baseline;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 12px;
}
.rows li > .row-main:first-child {
  grid-column: 1 / -1;
}
.row-sub {
  grid-column: 2;
  color: var(--muted);
  font-size: 0.85rem;
}
.rows li > .row-main:first-child + .row-sub {
  grid-column: 1 / -1;
}
.req {
  margin-bottom: 8px;
}
.req .rows li {
  border: 0;
  padding: 6px 0;
  border-top: 1px solid var(--line);
  border-radius: 0;
}
.priority {
  font-size: 0.75rem;
  color: var(--muted);
  font-weight: 400;
}
.callout {
  padding: 10px 12px;
  border-radius: 10px;
}
.callout[data-tone='bad'] {
  background: var(--bad-bg);
  color: var(--bad);
}
.facts {
  display: grid;
  gap: 6px;
  margin: 0;
}
.facts div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 12px;
}
.facts dt {
  color: var(--muted);
}
.facts dd {
  margin: 0;
  text-align: right;
}
.charts {
  display: grid;
  gap: 8px;
}
@media (min-width: 720px) {
  .charts {
    grid-template-columns: repeat(2, 1fr);
  }
}
.trend {
  margin: 0;
}
.trend figcaption {
  display: flex;
  justify-content: space-between;
  color: var(--muted);
  font-size: 0.9rem;
}
.trend figcaption strong {
  color: var(--fg);
}
.trend svg {
  width: 100%;
  height: 120px;
  display: block;
}
.trend .line {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.trend .dot {
  fill: var(--accent);
}
.trend .threshold {
  stroke: var(--muted);
  stroke-dasharray: 4 4;
  vector-effect: non-scaling-stroke;
}
.trend details {
  font-size: 0.85rem;
}
.trend summary {
  cursor: pointer;
  padding: 8px 0;
  min-height: 44px;
  display: flex;
  align-items: center;
}
.trend table {
  width: 100%;
  border-collapse: collapse;
}
.trend th,
.trend td {
  text-align: left;
  padding: 2px 0;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
