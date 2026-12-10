"""Assemble GitHub Pages coverage reports, badges, and root overview portal."""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

DEFAULT_REPOSITORY = "g1331/autra"
REPOSITORY_PATTERN = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
COMMIT_SHA_PATTERN = re.compile(r"^[0-9a-fA-F]{7,40}$")
RUN_ID_PATTERN = re.compile(r"^[0-9]+$")
IGNORE_PATTERNS = shutil.ignore_patterns("*.json", "lcov*", "gcov-warnings.txt")

# Baseline: master coverage run 48447367455. The first metric is shown on the card.
COVERAGE_FLOORS = {
    "c": {"line_percent": 71.0, "branch_percent": 49.2},
    "rust": {"lines_percent": 83.0, "functions_percent": 78.0},
    "ui": {"lines_percent": 80.0, "branches_percent": 72.0},
    "python": {"combined_percent": 73.0, "branches_percent": 68.0},
}

# Inline brand emblem derived from ui/public/logo-app.svg (no external requests).
BRAND_MARK_SVG = """<svg class="brand-mark" viewBox="0 0 128 128" width="28" height="28" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="autra-shard-back" x1="14" y1="14" x2="114" y2="114" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0A84FF"/>
      <stop offset="48%" stop-color="#8A1EFF"/>
      <stop offset="100%" stop-color="#FE2857"/>
    </linearGradient>
    <linearGradient id="autra-shard-front" x1="12" y1="112" x2="114" y2="16" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FF8C00"/>
      <stop offset="46%" stop-color="#FE2857"/>
      <stop offset="100%" stop-color="#B01EFF"/>
    </linearGradient>
    <linearGradient id="autra-core" x1="24" y1="24" x2="104" y2="104" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#14161E"/>
      <stop offset="100%" stop-color="#050609"/>
    </linearGradient>
    <linearGradient id="autra-car-body" x1="33.8" y1="80.8" x2="94.2" y2="47.7" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FF9500"/>
      <stop offset="42%" stop-color="#FE2857"/>
      <stop offset="78%" stop-color="#D61E88"/>
      <stop offset="100%" stop-color="#A020F0"/>
    </linearGradient>
    <linearGradient id="autra-car-lamp" x1="64" y1="65" x2="64" y2="79" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="100%" stop-color="#FFE8D9"/>
    </linearGradient>
    <clipPath id="autra-core-clip">
      <rect x="24" y="24" width="80" height="80" rx="16"/>
    </clipPath>
  </defs>
  <g transform="translate(-9.22 -11.55) scale(1.1760)">
    <rect x="19" y="15" width="90" height="90" rx="22" transform="rotate(-7 64 60)" fill="url(#autra-shard-back)"/>
    <rect x="16" y="21" width="92" height="92" rx="22" transform="rotate(8 62 67)" fill="url(#autra-shard-front)"/>
    <rect x="24" y="24" width="80" height="80" rx="16" fill="url(#autra-core)"/>
    <g clip-path="url(#autra-core-clip)">
      <path fill-rule="evenodd" d="M 60.28 48.69 C 62.09 48.52, 62.62 48.55, 64.00 48.59 C 65.38 48.62, 67.41 48.75, 68.92 48.91 C 70.42 49.08, 72.22 49.37, 73.41 49.61 C 74.61 49.85, 75.42 50.00, 76.39 50.43 C 77.36 50.86, 77.89 50.95, 79.45 52.29 C 81.02 53.62, 84.18 57.23, 86.17 58.79 C 88.16 60.36, 90.72 61.15, 91.90 62.06 C 93.09 62.96, 93.22 63.65, 93.58 64.46 C 93.94 65.27, 94.10 65.20, 94.14 67.11 C 94.19 69.02, 94.01 74.60, 93.88 76.38 C 93.75 78.16, 93.59 77.70, 93.33 78.23 C 93.08 78.76, 92.81 79.27, 92.28 79.72 C 91.76 80.16, 90.83 80.78, 90.03 80.98 C 89.24 81.18, 88.18 81.19, 87.32 80.99 C 86.47 80.78, 85.46 80.29, 84.69 79.68 C 83.91 79.08, 82.11 77.84, 82.46 77.21 C 82.82 76.58, 86.01 76.13, 86.91 75.75 C 87.81 75.36, 87.74 75.19, 88.10 74.83 C 88.46 74.46, 88.72 74.18, 89.15 73.49 C 89.59 72.80, 90.37 71.46, 90.81 70.51 C 91.26 69.56, 91.77 68.24, 91.93 67.54 C 92.09 66.83, 92.02 66.46, 91.82 66.08 C 91.61 65.70, 91.54 65.27, 90.63 65.17 C 89.72 65.06, 87.92 65.04, 86.14 65.41 C 84.36 65.79, 81.15 66.78, 79.52 67.52 C 77.90 68.25, 77.18 68.81, 75.97 70.01 C 74.77 71.22, 72.85 74.06, 72.00 75.04 C 71.16 76.02, 71.32 75.80, 70.72 76.15 C 70.11 76.49, 69.16 76.98, 68.24 77.19 C 67.33 77.40, 66.02 77.49, 64.98 77.45 C 63.95 77.42, 62.68 77.24, 61.80 76.98 C 60.91 76.71, 60.02 76.18, 59.46 75.80 C 58.89 75.43, 59.05 75.64, 58.24 74.62 C 57.43 73.61, 55.25 70.51, 54.40 69.47 C 53.55 68.43, 53.50 68.55, 52.93 68.13 C 52.36 67.71, 51.93 67.32, 50.84 66.84 C 49.75 66.35, 47.88 65.53, 46.11 65.10 C 44.35 64.66, 41.16 64.22, 39.81 64.13 C 38.46 64.03, 38.13 64.34, 37.68 64.49 C 37.23 64.63, 37.16 64.84, 36.99 65.06 C 36.82 65.27, 36.66 65.41, 36.64 65.84 C 36.62 66.27, 36.58 66.89, 36.86 67.74 C 37.13 68.59, 37.88 70.21, 38.37 71.15 C 38.87 72.10, 39.48 73.04, 39.95 73.65 C 40.42 74.27, 40.76 74.61, 41.29 74.98 C 41.83 75.34, 42.41 75.65, 43.29 75.94 C 44.17 76.23, 46.78 76.19, 46.79 76.78 C 46.80 77.36, 44.32 78.95, 43.36 79.59 C 42.40 80.23, 41.64 80.58, 40.76 80.79 C 39.89 81.00, 38.73 81.08, 37.90 80.90 C 37.08 80.72, 36.18 80.19, 35.61 79.68 C 35.04 79.17, 34.61 78.41, 34.32 77.73 C 34.04 77.05, 33.93 77.28, 33.84 75.41 C 33.75 73.53, 33.70 67.84, 33.76 66.03 C 33.82 64.23, 33.98 64.71, 34.22 64.12 C 34.46 63.53, 34.78 62.88, 35.24 62.33 C 35.70 61.77, 36.14 61.28, 37.09 60.66 C 38.05 60.04, 39.66 59.74, 41.20 58.45 C 42.74 57.15, 45.47 53.76, 46.70 52.56 C 47.93 51.36, 47.93 51.40, 48.89 50.94 C 49.84 50.48, 50.85 50.03, 52.67 49.67 C 54.49 49.31, 58.46 48.86, 60.28 48.69 Z M 57.03 51.50 C 59.02 51.40, 62.28 51.40, 64.14 51.46 C 65.99 51.52, 67.65 51.72, 68.64 51.86 C 69.62 52.00, 69.81 52.12, 70.28 52.32 C 70.75 52.53, 71.12 52.74, 71.58 53.12 C 72.05 53.51, 72.11 53.43, 73.21 54.74 C 74.31 56.04, 77.92 60.23, 78.45 61.29 C 78.98 62.36, 79.83 61.67, 76.52 61.38 C 73.22 61.09, 62.83 59.92, 57.80 59.49 C 52.77 59.06, 47.16 58.90, 45.07 58.69 C 42.99 58.48, 44.72 58.41, 44.77 58.18 C 44.82 57.96, 44.82 57.95, 45.38 57.28 C 45.94 56.60, 47.58 54.68, 48.27 53.98 C 48.95 53.27, 49.13 53.16, 49.68 52.86 C 50.23 52.56, 50.54 52.29, 51.71 52.08 C 52.89 51.86, 55.04 51.60, 57.03 51.50 Z" fill="url(#autra-car-body)"/>
      <path d="M 41.03 67.28 C 41.32 67.17, 41.63 67.14, 42.19 67.20 C 42.75 67.27, 43.39 67.34, 44.52 67.68 C 45.64 68.02, 48.26 68.89, 49.21 69.31 C 50.16 69.73, 50.09 69.92, 50.47 70.31 C 50.84 70.70, 51.29 71.34, 51.55 71.76 C 51.80 72.18, 52.01 72.58, 52.08 72.91 C 52.15 73.25, 52.13 73.62, 51.96 73.84 C 51.80 74.07, 51.64 74.28, 51.05 74.33 C 50.46 74.39, 49.20 74.27, 48.26 74.18 C 47.33 74.08, 45.98 73.91, 45.21 73.73 C 44.45 73.55, 43.99 73.42, 43.48 73.08 C 42.96 72.74, 42.47 72.26, 42.00 71.61 C 41.52 70.96, 40.76 69.62, 40.50 69.02 C 40.25 68.43, 40.31 68.17, 40.39 67.89 C 40.47 67.61, 40.74 67.39, 41.03 67.28 Z M 87.53 67.82 C 88.34 67.73, 88.39 67.96, 88.58 68.19 C 88.78 68.42, 88.96 68.68, 88.74 69.28 C 88.52 69.89, 87.71 71.32, 87.23 71.99 C 86.76 72.66, 86.28 73.14, 85.78 73.49 C 85.27 73.84, 84.77 74.00, 84.08 74.18 C 83.38 74.35, 82.24 74.50, 81.41 74.59 C 80.59 74.67, 79.48 74.76, 78.94 74.71 C 78.40 74.66, 78.19 74.47, 78.02 74.25 C 77.85 74.03, 77.84 73.63, 77.88 73.33 C 77.93 73.02, 78.10 72.70, 78.31 72.35 C 78.52 71.99, 78.85 71.50, 79.19 71.12 C 79.54 70.75, 79.76 70.38, 80.46 70.00 C 81.16 69.62, 82.43 69.08, 83.56 68.73 C 84.69 68.39, 86.73 67.91, 87.53 67.82 Z" fill="url(#autra-car-lamp)"/>
    </g>
  </g>
</svg>"""

FAVICON_DATA_URI = (
    "data:image/svg+xml,"
    "%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20viewBox%3D'0%200%2032%2032'%3E"
    "%3Crect%20width%3D'32'%20height%3D'32'%20rx%3D'6'%20fill%3D'%2316171a'%2F%3E"
    "%3Cpath%20d%3D'M16%206L25%2025H21.2L19.1%2020.4H12.9L10.8%2025H7L16%206ZM17.7%2017.2L16%2013.3L14.3%2017.2H17.7Z'%20fill%3D'%233b74e8'%2F%3E"
    "%3C%2Fsvg%3E"
)

EXTERNAL_ICON_SVG = (
    '<svg class="icon" viewBox="0 0 16 16" width="14" height="14" fill="none" '
    'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" '
    'aria-hidden="true"><path d="M6.5 3.5H3.5v9h9v-3M9.5 3.5h3v3M8 8l4.5-4.5"/></svg>'
)

ARROW_RIGHT_SVG = (
    '<svg class="icon" viewBox="0 0 16 16" width="14" height="14" fill="none" '
    'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" '
    'aria-hidden="true"><path d="M3.5 8h9M8.5 4l4 4-4 4"/></svg>'
)

PORTAL_CSS = """
:root {
  color-scheme: dark;
  --shell: #16171a;
  --surface: #191a1e;
  --canvas: #1c1d21;
  --overlay: #212328;
  --control: #23252a;
  --hover: #26282e;
  --line: #2b2d33;
  --border-control: #353840;
  --border-strong: #6e737d;
  --text-primary: #e8e9ec;
  --text-secondary: #9296a0;
  --text-muted: #8b909c;
  --primary: #3b74e8;
  --primary-hover: #4b82f0;
  --link: #5c92f7;
  --success: #3ea872;
  --warning: #d49a3a;
  --error: #e05d5d;
  --font-ui: 'Segoe UI Variable', 'Segoe UI', system-ui, -apple-system, 'PingFang SC', 'Noto Sans CJK SC', 'Source Han Sans SC', sans-serif;
  --font-mono: 'Cascadia Code', Consolas, ui-monospace, 'SFMono-Regular', 'Courier New', monospace;
}

*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  background: var(--shell);
  color: var(--text-primary);
  font-family: var(--font-ui);
  font-size: 13px;
  line-height: 1.5;
  font-synthesis: weight;
  -webkit-font-smoothing: antialiased;
}

a {
  color: var(--link);
  text-decoration: none;
}

a:hover {
  color: var(--primary-hover);
  text-decoration: underline;
}

a:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
  border-radius: 3px;
}

.topbar {
  background: var(--surface);
  border-bottom: 1px solid var(--line);
}

.topbar-inner {
  max-width: 1360px;
  margin: 0 auto;
  padding: 12px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.brand-mark {
  flex-shrink: 0;
  display: block;
}

.brand-copy {
  min-width: 0;
}

.brand-title-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}

.brand-title {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.2;
  color: var(--text-primary);
}

.brand-standard {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-secondary);
  background: var(--overlay);
  border: 1px solid var(--line);
  border-radius: 3px;
  padding: 1px 6px;
  white-space: nowrap;
}

.brand-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 5px;
  border: 1px solid var(--border-control);
  background: var(--control);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  text-decoration: none;
  transition: background-color 120ms cubic-bezier(0.16, 1, 0.3, 1), border-color 120ms cubic-bezier(0.16, 1, 0.3, 1);
}

.btn:hover {
  background: var(--hover);
  border-color: var(--border-strong);
  color: var(--text-primary);
  text-decoration: none;
}

.btn-primary {
  background: var(--primary);
  border-color: var(--primary);
  color: #ffffff;
}

.btn-primary:hover {
  background: var(--primary-hover);
  border-color: var(--primary-hover);
  color: #ffffff;
}

.icon {
  flex-shrink: 0;
  display: block;
}

.page {
  max-width: 1360px;
  margin: 0 auto;
  padding: 20px 24px 32px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.meta-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
  flex-wrap: wrap;
  padding: 10px 14px;
  background: var(--canvas);
  border: 1px solid var(--line);
  border-radius: 6px;
}

.meta-heading {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}

.section-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.section-note {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.meta-items {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-secondary);
}

.meta-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.meta-label {
  color: var(--text-muted);
}

.mono {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.cards-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.suite-card {
  display: flex;
  flex-direction: column;
  background: var(--canvas);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 16px;
  min-width: 0;
  transition: border-color 120ms cubic-bezier(0.16, 1, 0.3, 1), background-color 120ms cubic-bezier(0.16, 1, 0.3, 1);
}

.suite-card.is-available:hover {
  border-color: var(--border-control);
  background: var(--overlay);
}

.suite-card.is-unavailable {
  background: var(--surface);
}

.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.card-title-group {
  min-width: 0;
}

.card-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.card-title a {
  color: var(--text-primary);
}

.card-title a:hover {
  color: var(--link);
}

.card-subtitle {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.role-tag {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 20px;
  color: var(--text-secondary);
  background: var(--shell);
  border: 1px solid var(--line);
  border-radius: 3px;
  padding: 0 6px;
  white-space: nowrap;
}

.card-hero {
  margin-top: 14px;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.metric-value {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 26px;
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.1;
  color: var(--text-primary);
}

.metric-value.is-muted {
  font-size: 15px;
  color: var(--text-muted);
}

.metric-caption {
  font-size: 11px;
  color: var(--text-muted);
  text-align: right;
}

.metric-floor {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--text-muted);
}

.meter {
  margin-top: 10px;
  height: 4px;
  border-radius: 2px;
  background: var(--line);
  overflow: hidden;
}

.meter-fill {
  height: 100%;
  border-radius: 2px;
}

.meter-fill.tone-success {
  background: var(--success);
}

.meter-fill.tone-warning {
  background: var(--warning);
}

.meter-fill.tone-error {
  background: var(--error);
}

.metrics-list {
  margin: 14px 0 0;
  padding: 12px 0 0;
  border-top: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1 1 auto;
}

.metric-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.metric-row dt {
  color: var(--text-secondary);
  min-width: 0;
  overflow-wrap: anywhere;
}

.metric-row dd {
  margin: 0;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
  white-space: nowrap;
}

.metric-detail {
  font-size: 11px;
  color: var(--text-muted);
}

.unavailable-copy {
  margin: 14px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  font-size: 12px;
  color: var(--text-muted);
  flex: 1 1 auto;
}

.card-foot {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.card-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--link);
  white-space: nowrap;
}

.card-link:hover {
  color: var(--primary-hover);
}

.card-status-muted {
  font-size: 12px;
  color: var(--text-muted);
}

.card-path {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
  overflow-wrap: anywhere;
  text-align: right;
}

.panel {
  background: var(--canvas);
  border: 1px solid var(--line);
  border-radius: 6px;
  overflow: hidden;
}

.panel-head {
  padding: 13px 16px;
  border-bottom: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.panel-head-copy {
  min-width: 0;
}

.panel-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
  flex-shrink: 1;
  max-width: 100%;
}

.panel-body {
  padding: 16px;
}

.diagram-plate {
  display: block;
  background: #ffffff;
  border: 1px solid var(--line);
  border-radius: 5px;
  padding: 10px;
  overflow: hidden;
}

.diagram-plate img {
  display: block;
  width: 100%;
  height: auto;
}

.empty-state {
  margin: 0;
  padding: 18px 14px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 5px;
  color: var(--text-secondary);
  font-size: 12px;
}

.footer {
  padding-top: 12px;
  border-top: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-muted);
}

.footer-links {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.footer-links a {
  color: var(--text-secondary);
}

.footer-links a:hover {
  color: var(--text-primary);
}

@media (min-width: 1081px) {
  .card-subtitle {
    min-height: 2lh;
  }
}

@media (max-width: 1080px) {
  .cards-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .topbar-inner, .page {
    padding-left: 16px;
    padding-right: 16px;
  }
  .cards-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .btn, .suite-card {
    transition: none;
  }
}
"""


@dataclass(frozen=True)
class MetricRow:
    label: str
    value: str
    detail: str = ""


@dataclass(frozen=True)
class SuiteReport:
    slug: str
    tag: str
    title: str
    subtitle: str
    href: str | None
    primary_label: str
    primary_percent: float | None
    primary_display: str | None
    metrics: tuple[MetricRow, ...]
    available: bool = True
    display_path: str | None = None


@dataclass(frozen=True)
class SuitePlan:
    report: SuiteReport
    source: Path | None
    badges: tuple[tuple[str, str, str], ...]
    managed_badges: tuple[str, ...]
    coverage: dict[str, float] = field(default_factory=dict)


@dataclass(frozen=True)
class BuildMetadata:
    repository: str = DEFAULT_REPOSITORY
    ref_name: str | None = None
    commit_sha: str | None = None
    built_at: str | None = None
    run_url: str | None = None


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


class CoverageThresholdError(ValueError):
    """Coverage fell below a floor after the portal was assembled."""


def _validate_threshold_keys(config: object, expected: dict, location: str) -> None:
    if not isinstance(config, dict):
        raise TypeError(f"{location} must be a JSON object")
    unknown = sorted(config.keys() - expected.keys())
    missing = sorted(expected.keys() - config.keys())
    if unknown or missing:
        raise ValueError(f"{location}: unknown keys {unknown}; missing keys {missing}")


def _valid_percent(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0.0 <= value <= 100.0


def _load_thresholds(path: Path | None) -> dict[str, dict[str, float]]:
    config = COVERAGE_FLOORS if path is None else read_json(path)
    location = str(path) if path is not None else "Coverage floors"
    _validate_threshold_keys(config, COVERAGE_FLOORS, location)
    for slug, expected in COVERAGE_FLOORS.items():
        _validate_threshold_keys(config[slug], expected, f"{location}: {slug}")
        for metric, value in config[slug].items():
            if not _valid_percent(value):
                raise ValueError(f"{location}: {slug} / {metric} must be a finite number from 0 to 100")
    return config


def _threshold_failures(plans: Sequence[SuitePlan], thresholds: dict[str, dict[str, float]]) -> list[str]:
    failures = []
    for plan in plans:
        if not plan.report.available:
            continue
        slug = plan.report.slug
        for metric, floor in thresholds[slug].items():
            actual = plan.coverage.get(metric)
            if not _valid_percent(actual):
                raise ValueError(f"{slug} / {metric}: report must provide a finite percentage from 0 to 100")
            if actual < floor:
                # Preserve the visible difference for a regression smaller than the display precision.
                if f"{actual:.1f}" == f"{floor:.1f}":
                    comparison = f"actual {actual}% < floor {floor}% (delta {actual - floor:+.6g} pp)"
                else:
                    comparison = f"actual {actual:.1f}% < floor {floor:.1f}% (delta {actual - floor:+.1f} pp)"
                failures.append(f"| {slug} | {metric} | {comparison} |")
    return failures


def write_badge(output: Path, name: str, label: str, percent: str) -> None:
    # Use red below 60%, amber below 80%, and green from 80%.
    value = float(percent)
    color = "#b42318" if value < 60 else "#8a5300" if value < 80 else "#216e39"
    label_width = len(label) * 7 + 12
    value_width = (len(percent) + 1) * 7 + 12
    width = label_width + value_width
    escaped_label = html.escape(label, quote=True)
    escaped_percent = html.escape(percent, quote=True)
    (output / f"{name}.svg").write_text(
        f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="20"
     viewBox="0 0 {width} 20" role="img" aria-label="{escaped_label}: {escaped_percent}%">
  <title>{escaped_label}: {escaped_percent}%</title>
  <rect width="{width}" height="20" rx="3" fill="{color}"/>
  <rect width="{label_width}" height="20" rx="3" fill="#444"/>
  <path d="M{label_width - 3} 0h3v20h-3z" fill="#444"/>
  <g fill="#fff" text-anchor="middle" font-family="Verdana, sans-serif" font-size="11">
    <text x="{label_width / 2:g}" y="14">{escaped_label}</text>
    <text x="{label_width + value_width / 2:g}" y="14">{escaped_percent}%</text>
  </g>
</svg>
""",
        encoding="utf-8",
    )


def _format_ratio(covered: object, total: object) -> str:
    if isinstance(covered, int) and not isinstance(covered, bool) and isinstance(total, int) and not isinstance(total, bool):
        return f"{covered:,} / {total:,}"
    return ""


def _status_tone(percent: float) -> str:
    if percent < 60.0:
        return "error"
    if percent < 80.0:
        return "warning"
    return "success"


def _clamp_percent(percent: float) -> float:
    return max(0.0, min(100.0, percent))


def _sanitize_repository(value: str | None) -> str:
    if value and REPOSITORY_PATTERN.fullmatch(value.strip()):
        return value.strip()
    return DEFAULT_REPOSITORY


def _sanitize_commit(value: str | None) -> str | None:
    if value and COMMIT_SHA_PATTERN.fullmatch(value.strip()):
        return value.strip().lower()
    return None


def _sanitize_https_url(value: str | None) -> str | None:
    if value and value.strip().startswith("https://"):
        return value.strip()
    return None


def collect_build_metadata(
    *,
    repository: str | None = None,
    ref_name: str | None = None,
    commit: str | None = None,
    built_at: str | None = None,
    run_url: str | None = None,
) -> BuildMetadata:
    repo = _sanitize_repository(repository or os.environ.get("GITHUB_REPOSITORY"))
    resolved_ref = (ref_name if ref_name is not None else os.environ.get("GITHUB_REF_NAME")) or None
    if resolved_ref is not None:
        resolved_ref = resolved_ref.strip() or None
    resolved_commit = _sanitize_commit(commit if commit is not None else os.environ.get("GITHUB_SHA"))

    resolved_run_url = _sanitize_https_url(run_url)
    if resolved_run_url is None and run_url is None:
        server = _sanitize_https_url(os.environ.get("GITHUB_SERVER_URL")) or "https://github.com"
        run_id = (os.environ.get("GITHUB_RUN_ID") or "").strip()
        if run_id and RUN_ID_PATTERN.fullmatch(run_id):
            resolved_run_url = f"{server.rstrip('/')}/{repo}/actions/runs/{run_id}"

    resolved_built_at = built_at
    if resolved_built_at is None:
        resolved_built_at = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    else:
        resolved_built_at = resolved_built_at.strip() or None

    return BuildMetadata(
        repository=repo,
        ref_name=resolved_ref,
        commit_sha=resolved_commit,
        built_at=resolved_built_at,
        run_url=resolved_run_url,
    )


def resolve_site_root(output: Path, site_root: Path | None = None) -> Path:
    if site_root is not None:
        return site_root
    if output.name == "coverage":
        return output.parent
    return output


def _copy_report_tree(source: Path, destination: Path) -> None:
    if destination.exists():
        shutil.rmtree(destination)
    shutil.copytree(source, destination, ignore=IGNORE_PATTERNS)


def _unavailable_suite(slug: str, tag: str, title: str, subtitle: str, primary_label: str) -> SuiteReport:
    return SuiteReport(
        slug=slug,
        tag=tag,
        title=title,
        subtitle=subtitle,
        href=None,
        primary_label=primary_label,
        primary_percent=None,
        primary_display=None,
        metrics=(),
        available=False,
    )


def _inspect_c_suite(
    reports: Path, coverage_href_prefix: str, coverage_display_prefix: str, *, allow_partial: bool
) -> SuitePlan:
    source = reports / "coverage-c-linux"
    summary_path = source / "coverage-summary.json"
    entry = source / "index.html"
    title = "C Runtime & Generated C"
    subtitle = "gcovr · BSW, MCAL, OS, host & generated C"
    managed_badges = ("c-lines", "c-branches")

    if not summary_path.is_file() or not entry.is_file():
        if allow_partial:
            return SuitePlan(
                report=_unavailable_suite("c", "C99", title, subtitle, "Line coverage"),
                source=None,
                badges=(),
                managed_badges=managed_badges,
            )
        missing = summary_path if not summary_path.is_file() else entry
        raise FileNotFoundError(missing)

    totals = read_json(summary_path)
    line_pct = float(totals["line_percent"])
    branch_pct = float(totals["branch_percent"])
    rows = [
        MetricRow("Lines", f"{line_pct:.1f}%", _format_ratio(totals.get("line_covered"), totals.get("line_total"))),
        MetricRow(
            "Branches",
            f"{branch_pct:.1f}%",
            _format_ratio(totals.get("branch_covered"), totals.get("branch_total")),
        ),
    ]
    if "function_percent" in totals:
        rows.append(
            MetricRow(
                "Functions",
                f"{float(totals['function_percent']):.1f}%",
                _format_ratio(totals.get("function_covered"), totals.get("function_total")),
            )
        )

    suite = SuiteReport(
        slug="c",
        tag="C99",
        title=title,
        subtitle=subtitle,
        href=f"{coverage_href_prefix}c/",
        display_path=f"{coverage_display_prefix}c/",
        primary_label="Line coverage",
        primary_percent=line_pct,
        primary_display=f"{line_pct:.1f}%",
        metrics=tuple(rows),
    )
    badges = (
        ("c-lines", "C lines", f"{line_pct:.1f}"),
        ("c-branches", "C branches", f"{branch_pct:.1f}"),
    )
    return SuitePlan(suite, source, badges, managed_badges, {"line_percent": line_pct, "branch_percent": branch_pct})


def _inspect_rust_suite(
    reports: Path, coverage_href_prefix: str, coverage_display_prefix: str, *, allow_partial: bool
) -> SuitePlan:
    rust = reports / "coverage-rust-linux"
    summary_path = rust / "core/coverage.json"
    workspace_path = rust / "coverage.json"
    source = rust / "html"
    entry = source / "index.html"
    title = "Rust Workspace"
    subtitle = "cargo-llvm-cov · Core and Desktop (src-tauri)"
    managed_badges = ("rust-core",)

    missing = next((path for path in (summary_path, workspace_path, entry) if not path.is_file()), None)
    if missing is not None:
        if allow_partial:
            return SuitePlan(
                report=_unavailable_suite("rust", "RUST", title, subtitle, "Core line coverage"),
                source=None,
                badges=(),
                managed_badges=managed_badges,
            )
        raise FileNotFoundError(missing)

    totals = read_json(summary_path)["data"][0]["totals"]
    lines = totals["lines"]
    line_pct = float(lines["percent"])
    coverage = {"lines_percent": line_pct}
    rows = [
        MetricRow("Core lines", f"{line_pct:.2f}%", _format_ratio(lines.get("covered"), lines.get("count"))),
    ]
    if isinstance(totals.get("regions"), dict) and "percent" in totals["regions"]:
        regions = totals["regions"]
        rows.append(
            MetricRow(
                "Core regions",
                f"{float(regions['percent']):.2f}%",
                _format_ratio(regions.get("covered"), regions.get("count")),
            )
        )
    if isinstance(totals.get("functions"), dict) and "percent" in totals["functions"]:
        functions = totals["functions"]
        function_pct = float(functions["percent"])
        coverage["functions_percent"] = function_pct
        rows.append(
            MetricRow(
                "Core functions",
                f"{function_pct:.2f}%",
                _format_ratio(functions.get("covered"), functions.get("count")),
            )
        )

    desktop = [
        entry["summary"] for entry in read_json(workspace_path)["data"][0]["files"]
        if "src-tauri" in Path(entry["filename"]).parts
    ]
    if not desktop:
        raise ValueError(f"No Desktop (src-tauri) files in {workspace_path}")
    for metric in ("lines", "functions"):
        count = sum(file[metric]["count"] for file in desktop)
        covered = sum(file[metric]["covered"] for file in desktop)
        rows.append(MetricRow(
            f"Desktop {metric}", f"{100 * covered / count if count else 0.0:.2f}%", _format_ratio(covered, count),
        ))

    suite = SuiteReport(
        slug="rust",
        tag="RUST",
        title=title,
        subtitle=subtitle,
        href=f"{coverage_href_prefix}rust/",
        display_path=f"{coverage_display_prefix}rust/",
        primary_label="Core line coverage",
        primary_percent=line_pct,
        primary_display=f"{line_pct:.2f}%",
        metrics=tuple(rows),
    )
    badges = (("rust-core", "Rust core", f"{line_pct:.2f}"),)
    return SuitePlan(suite, source, badges, managed_badges, coverage)


def _inspect_ui_suite(
    reports: Path, coverage_href_prefix: str, coverage_display_prefix: str, *, allow_partial: bool
) -> SuitePlan:
    source = reports / "coverage-ui-linux"
    summary_path = source / "coverage-summary.json"
    entry = source / "index.html"
    title = "TypeScript Workbench UI"
    subtitle = "Vitest V8 · ui/src"
    managed_badges = ("ui-lines",)

    if not summary_path.is_file() or not entry.is_file():
        if allow_partial:
            return SuitePlan(
                report=_unavailable_suite("ui", "UI", title, subtitle, "Line coverage"),
                source=None,
                badges=(),
                managed_badges=managed_badges,
            )
        missing = summary_path if not summary_path.is_file() else entry
        raise FileNotFoundError(missing)

    totals = read_json(summary_path)["total"]
    lines = totals["lines"]
    line_pct = float(lines["pct"])
    coverage = {"lines_percent": line_pct}
    line_display = f"{line_pct:g}"
    rows = [
        MetricRow("Lines", f"{line_display}%", _format_ratio(lines.get("covered"), lines.get("total"))),
    ]
    if isinstance(totals.get("branches"), dict) and "pct" in totals["branches"]:
        branches = totals["branches"]
        branch_pct = float(branches["pct"])
        coverage["branches_percent"] = branch_pct
        rows.append(
            MetricRow(
                "Branches",
                f"{branch_pct:g}%",
                _format_ratio(branches.get("covered"), branches.get("total")),
            )
        )
    if isinstance(totals.get("functions"), dict) and "pct" in totals["functions"]:
        functions = totals["functions"]
        rows.append(
            MetricRow(
                "Functions",
                f"{float(functions['pct']):g}%",
                _format_ratio(functions.get("covered"), functions.get("total")),
            )
        )

    suite = SuiteReport(
        slug="ui",
        tag="UI",
        title=title,
        subtitle=subtitle,
        href=f"{coverage_href_prefix}ui/",
        display_path=f"{coverage_display_prefix}ui/",
        primary_label="Line coverage",
        primary_percent=line_pct,
        primary_display=f"{line_display}%",
        metrics=tuple(rows),
    )
    badges = (("ui-lines", "UI lines", line_display),)
    return SuitePlan(suite, source, badges, managed_badges, coverage)


def _inspect_python_suite(
    reports: Path, coverage_href_prefix: str, coverage_display_prefix: str, *, allow_partial: bool
) -> SuitePlan:
    python_dir = reports / "coverage-python-linux"
    summary_path = python_dir / "coverage.json"
    source = python_dir / "html"
    entry = source / "index.html"
    title = "Python Tooling"
    subtitle = "coverage.py · tools/python/src"
    managed_badges = ("python",)

    if not summary_path.is_file() or not entry.is_file():
        if allow_partial:
            return SuitePlan(
                report=_unavailable_suite("python", "PYTHON", title, subtitle, "Combined coverage"),
                source=None,
                badges=(),
                managed_badges=managed_badges,
            )
        missing = summary_path if not summary_path.is_file() else entry
        raise FileNotFoundError(missing)

    totals = read_json(summary_path)["totals"]
    display_str = str(totals["percent_covered_display"])
    combined_pct = float(totals.get("percent_covered", display_str))
    coverage = {"combined_percent": combined_pct} if "percent_covered" in totals else {}
    rows: list[MetricRow] = []
    if "percent_statements_covered" in totals:
        rows.append(
            MetricRow(
                "Statements",
                f"{float(totals['percent_statements_covered']):.1f}%",
                _format_ratio(totals.get("covered_lines"), totals.get("num_statements")),
            )
        )
    elif "covered_lines" in totals and "num_statements" in totals:
        rows.append(
            MetricRow(
                "Statements",
                _format_ratio(totals.get("covered_lines"), totals.get("num_statements")),
            )
        )
    if "percent_branches_covered" in totals:
        branch_pct = float(totals["percent_branches_covered"])
        coverage["branches_percent"] = branch_pct
        rows.append(
            MetricRow(
                "Branches",
                f"{branch_pct:.1f}%",
                _format_ratio(totals.get("covered_branches"), totals.get("num_branches")),
            )
        )
    rows.append(MetricRow("Combined", f"{display_str}%"))

    suite = SuiteReport(
        slug="python",
        tag="PYTHON",
        title=title,
        subtitle=subtitle,
        href=f"{coverage_href_prefix}python/",
        display_path=f"{coverage_display_prefix}python/",
        primary_label="Combined coverage",
        primary_percent=combined_pct,
        primary_display=f"{display_str}%",
        metrics=tuple(rows),
    )
    badges = (("python", "Python", display_str),)
    return SuitePlan(suite, source, badges, managed_badges, coverage)


def _render_suite_card(suite: SuiteReport, floor: float) -> str:
    title = html.escape(suite.title)
    subtitle = html.escape(suite.subtitle)
    tag = html.escape(suite.tag)
    floor_html = f'<p class="metric-floor">Ratchet floor: ≥ {floor:.1f}%</p>'

    if not suite.available or suite.href is None or suite.primary_percent is None or suite.primary_display is None:
        return f"""      <article class="suite-card is-unavailable">
        <div class="card-head">
          <div class="card-title-group">
            <h3 class="card-title" title="{title}">{title}</h3>
            <p class="card-subtitle" title="{subtitle}">{subtitle}</p>
          </div>
          <span class="role-tag">{tag}</span>
        </div>
        <div class="card-hero">
          <span class="metric-value is-muted">Unavailable</span>
          <span class="metric-caption">{html.escape(suite.primary_label)}</span>
        </div>
        {floor_html}
        <p class="unavailable-copy">Report artifact was not included in this build.</p>
        <div class="card-foot">
          <span class="card-status-muted">No HTML report published</span>
        </div>
      </article>"""

    href = html.escape(suite.href, quote=True)
    display_path = html.escape(suite.display_path or suite.href, quote=True)
    primary_display = html.escape(suite.primary_display)
    primary_label = html.escape(suite.primary_label)
    tone = _status_tone(suite.primary_percent)
    width = _clamp_percent(suite.primary_percent)

    rows_html = []
    for row in suite.metrics:
        detail_html = f'<span class="metric-detail">{html.escape(row.detail)}</span>' if row.detail else ""
        rows_html.append(
            f'          <div class="metric-row"><dt>{html.escape(row.label)}</dt>'
            f"<dd><span>{html.escape(row.value)}</span>{detail_html}</dd></div>"
        )
    metrics_block = "\n".join(rows_html)

    return f"""      <article class="suite-card is-available">
        <div class="card-head">
          <div class="card-title-group">
            <h3 class="card-title" title="{title}"><a href="{href}">{title}</a></h3>
            <p class="card-subtitle" title="{subtitle}">{subtitle}</p>
          </div>
          <span class="role-tag">{tag}</span>
        </div>
        <div class="card-hero">
          <span class="metric-value">{primary_display}</span>
          <span class="metric-caption">{primary_label}</span>
        </div>
        <div class="meter" role="progressbar" aria-label="{title} {primary_label}" aria-valuenow="{width:.1f}" aria-valuemin="0" aria-valuemax="100">
          <div class="meter-fill tone-{tone}" style="width: {width:.1f}%"></div>
        </div>
        {floor_html}
        <dl class="metrics-list">
{metrics_block}
        </dl>
        <div class="card-foot">
          <a class="card-link" href="{href}">Open report {ARROW_RIGHT_SVG}</a>
          <span class="card-path" title="{display_path}">{display_path}</span>
        </div>
      </article>"""


def _render_metadata_items(metadata: BuildMetadata) -> str:
    items: list[str] = []
    repo_url = f"https://github.com/{metadata.repository}"
    if metadata.ref_name:
        items.append(
            f'<span class="meta-item"><span class="meta-label">Branch</span>'
            f'<span class="mono">{html.escape(metadata.ref_name)}</span></span>'
        )
    if metadata.commit_sha:
        short_sha = html.escape(metadata.commit_sha[:7])
        commit_href = html.escape(f"{repo_url}/commit/{metadata.commit_sha}", quote=True)
        items.append(
            f'<span class="meta-item"><span class="meta-label">Commit</span>'
            f'<a class="mono" href="{commit_href}">{short_sha}</a></span>'
        )
    if metadata.built_at:
        items.append(
            f'<span class="meta-item"><span class="meta-label">Published</span>'
            f'<span class="mono">{html.escape(metadata.built_at)}</span></span>'
        )
    if metadata.run_url:
        run_href = html.escape(metadata.run_url, quote=True)
        items.append(
            f'<span class="meta-item"><a href="{run_href}">Workflow run</a></span>'
        )
    return "\n        ".join(items)


def _render_architecture_section(site_root: Path) -> str:
    has_focused = (site_root / "architecture.svg").is_file()
    has_full = (site_root / "architecture-full.svg").is_file()

    actions: list[str] = []
    if has_focused:
        actions.append('<a class="btn" href="architecture.svg">Open CAN stack SVG</a>')
    if has_full:
        actions.append('<a class="btn" href="architecture-full.svg">Full R24-11 SWS matrix</a>')
    actions_html = f'<div class="panel-actions">{"".join(actions)}</div>' if actions else ""

    if has_focused:
        preview_href = "architecture.svg"
        preview_alt = "AUTOSAR Classic Platform R24-11 layered requirement accounting per module"
        body_html = (
            f'<a class="diagram-plate" href="{preview_href}">'
            f'<img src="{preview_href}" alt="{preview_alt}">'
            "</a>"
        )
    elif has_full:
        preview_href = "architecture-full.svg"
        preview_alt = "AUTOSAR Classic Platform R24-11 full module coverage matrix"
        body_html = (
            f'<a class="diagram-plate" href="{preview_href}">'
            f'<img src="{preview_href}" alt="{preview_alt}">'
            "</a>"
        )
    else:
        body_html = (
            '<p class="empty-state">'
            "Architecture requirement-accounting SVG diagrams were not included in this build."
            "</p>"
        )

    return f"""    <section class="panel" aria-labelledby="arch-heading">
      <div class="panel-head">
        <div class="panel-head-copy">
          <h2 id="arch-heading" class="section-title">AUTOSAR Classic R24-11 Requirement Accounting</h2>
          <p class="section-note">Each ring's percentage uses the entire R24-11 SWS document (including FlexRay, multicore, and optional features outside the active profile) as its denominator; hover a module in the SVG for its in-scope share. Newly landed M2 modules (CanSM, CanNm, Nm, Fls) are scheduled for inline test requirement tagging in v0.3.0 (#868).</p>
        </div>
        {actions_html}
      </div>
      <div class="panel-body">
        {body_html}
      </div>
    </section>"""


def render_portal_html(
    suites: Sequence[SuiteReport],
    *,
    site_root: Path,
    metadata: BuildMetadata,
    thresholds: dict[str, dict[str, float]],
) -> str:
    repo_url = html.escape(f"https://github.com/{metadata.repository}", quote=True)
    releases_url = html.escape(f"https://github.com/{metadata.repository}/releases", quote=True)
    cards_html = "\n".join(
        _render_suite_card(suite, thresholds[suite.slug][next(iter(COVERAGE_FLOORS[suite.slug]))])
        for suite in suites
    )
    meta_items_html = _render_metadata_items(metadata)
    meta_container = f'      <div class="meta-items">\n        {meta_items_html}\n      </div>' if meta_items_html else ""
    architecture_html = _render_architecture_section(site_root)

    return f"""<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Autra — Coverage &amp; Requirement Accounting</title>
  <meta name="description" content="Autra Classic AUTOSAR R24-11 workbench test coverage reports and requirement accounting portal.">
  <link rel="icon" type="image/svg+xml" href="{FAVICON_DATA_URI}">
  <style>{PORTAL_CSS}</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        {BRAND_MARK_SVG}
        <div class="brand-copy">
          <div class="brand-title-row">
            <h1 class="brand-title">Autra</h1>
            <span class="brand-standard">Classic AUTOSAR R24-11</span>
          </div>
          <p class="brand-subtitle">Visual configurator &amp; deterministic C99 / FreeRTOS virtual ECU workbench</p>
        </div>
      </div>
      <nav class="topbar-actions" aria-label="Project links">
        <a class="btn" href="{repo_url}">GitHub Repository {EXTERNAL_ICON_SVG}</a>
        <a class="btn btn-primary" href="{releases_url}">Releases {EXTERNAL_ICON_SVG}</a>
      </nav>
    </div>
  </header>

  <main class="page">
    <section class="meta-strip" aria-labelledby="coverage-heading">
      <div class="meta-heading">
        <h2 id="coverage-heading" class="section-title">Coverage Reports</h2>
        <p class="section-note">Linux coverage across C99, Rust, UI, and Python.</p>
      </div>
{meta_container}
    </section>

    <section class="cards-grid" aria-label="Test coverage suites">
{cards_html}
    </section>

{architecture_html}

    <footer class="footer">
      <span>Autra · Apache-2.0 · Test coverage reports and AUTOSAR requirement accounting.</span>
      <div class="footer-links">
        <a href="{repo_url}">Repository</a>
        <a href="{releases_url}">Releases</a>
      </div>
    </footer>
  </main>
</body>
</html>
"""


def render_coverage_redirect_html(suites: Sequence[SuiteReport], *, root_href: str) -> str:
    escaped_root = html.escape(root_href, quote=True)
    links = [
        f'      <li><a href="{html.escape(suite.slug, quote=True)}/">{html.escape(suite.title)}</a></li>'
        for suite in suites
        if suite.available
    ]
    links_html = "\n".join(links)
    return f"""<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="0; url={escaped_root}">
  <title>Autra Coverage Index</title>
  <link rel="icon" type="image/svg+xml" href="{FAVICON_DATA_URI}">
  <style>
    :root {{ color-scheme: dark; }}
    body {{
      margin: 0;
      padding: 32px 24px;
      background: #16171a;
      color: #e8e9ec;
      font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
      font-size: 13px;
      line-height: 1.6;
    }}
    main {{
      max-width: 560px;
      margin: 0 auto;
      padding: 20px;
      background: #1c1d21;
      border: 1px solid #2b2d33;
      border-radius: 6px;
    }}
    h1 {{ margin: 0 0 8px; font-size: 16px; font-weight: 600; }}
    p {{ margin: 0 0 12px; color: #9296a0; }}
    a {{ color: #5c92f7; text-decoration: none; }}
    a:hover {{ text-decoration: underline; }}
    ul {{ margin: 12px 0 0; padding-left: 18px; }}
  </style>
</head>
<body>
  <main>
    <h1>Autra Coverage Reports</h1>
    <p>Redirecting to the <a href="{escaped_root}">overview portal</a>.</p>
    <ul>
{links_html}
    </ul>
  </main>
</body>
</html>
"""


def assemble(
    reports: Path,
    output: Path,
    *,
    site_root: Path | None = None,
    allow_partial: bool = False,
    thresholds_path: Path | None = None,
    check_thresholds: bool = True,
    repository: str | None = None,
    ref_name: str | None = None,
    commit: str | None = None,
    built_at: str | None = None,
    run_url: str | None = None,
) -> Path:
    thresholds = _load_thresholds(thresholds_path)
    resolved_site_root = resolve_site_root(output, site_root)
    site_abs = resolved_site_root.resolve()
    output_abs = output.resolve()
    try:
        relative_output = output_abs.relative_to(site_abs)
    except ValueError as error:
        raise ValueError(f"output directory {output} must reside inside site root {resolved_site_root}") from error

    if relative_output.parts:
        coverage_href_prefix = "/".join(quote(part, safe="") for part in relative_output.parts) + "/"
        coverage_display_prefix = f"{relative_output.as_posix()}/"
    else:
        coverage_href_prefix = ""
        coverage_display_prefix = ""

    # Validate and parse all inputs before creating or mutating any files in output.
    plans = [
        inspect(reports, coverage_href_prefix, coverage_display_prefix, allow_partial=allow_partial)
        for inspect in (_inspect_c_suite, _inspect_rust_suite, _inspect_ui_suite, _inspect_python_suite)
    ]
    failures = _threshold_failures(plans, thresholds) if check_thresholds else []

    resolved_site_root.mkdir(parents=True, exist_ok=True)
    output.mkdir(parents=True, exist_ok=True)

    suites: list[SuiteReport] = []
    for plan in plans:
        suites.append(plan.report)
        destination = output / plan.report.slug
        if plan.report.available and plan.source is not None:
            _copy_report_tree(plan.source, destination)
            for badge_name, label, percent in plan.badges:
                write_badge(output, badge_name, label, percent)
        else:
            if destination.exists():
                shutil.rmtree(destination)
            for badge_name in plan.managed_badges:
                (output / f"{badge_name}.svg").unlink(missing_ok=True)

    metadata = collect_build_metadata(
        repository=repository,
        ref_name=ref_name,
        commit=commit,
        built_at=built_at,
        run_url=run_url,
    )
    index_path = resolved_site_root / "index.html"
    index_path.write_text(
        render_portal_html(suites, site_root=resolved_site_root, metadata=metadata, thresholds=thresholds),
        encoding="utf-8",
        newline="\n",
    )

    if relative_output.parts:
        root_href = "/".join(".." for _ in relative_output.parts) + "/"
        (output / "index.html").write_text(
            render_coverage_redirect_html(suites, root_href=root_href),
            encoding="utf-8",
            newline="\n",
        )

    if failures:
        raise CoverageThresholdError("\n".join([
            "## Coverage ratchet failed",
            "",
            "Open the assembled coverage reports to find untested paths in the affected suites.",
            "",
            "| Suite | Metric | Coverage regression |",
            "| --- | --- | --- |",
            *failures,
        ]))
    return index_path


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reports", type=Path, help="Directory containing downloaded run artifacts")
    parser.add_argument("output", type=Path, help="Coverage directory in the Pages site")
    parser.add_argument(
        "--site-root",
        type=Path,
        default=None,
        help="Pages site root directory for index.html (defaults to output parent when output is named 'coverage')",
    )
    parser.add_argument(
        "--allow-partial",
        action="store_true",
        help="Render unavailable cards and skip floor checks for missing suite reports",
    )
    parser.add_argument("--thresholds", type=Path, help="Override all configured floors with a JSON file")
    parser.add_argument(
        "--check-thresholds",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="Enforce coverage floors for available suites (default: enabled)",
    )
    parser.add_argument("--commit", default=None, help="Override commit SHA displayed in the portal header")
    parser.add_argument("--built-at", default=None, help="Override publication timestamp displayed in the portal")
    parser.add_argument("--ref-name", default=None, help="Override branch or ref name displayed in the portal")
    parser.add_argument("--run-url", default=None, help="Override workflow run URL displayed in the portal")
    args = parser.parse_args(argv)
    try:
        assemble(
            args.reports,
            args.output,
            site_root=args.site_root,
            allow_partial=args.allow_partial,
            thresholds_path=args.thresholds,
            check_thresholds=args.check_thresholds,
            commit=args.commit,
            built_at=args.built_at,
            ref_name=args.ref_name,
            run_url=args.run_url,
        )
    except CoverageThresholdError as error:
        print(error, file=sys.stderr)
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with Path(summary).open("a", encoding="utf-8") as step_summary:
                step_summary.write(f"\n{error}\n")
        return 1
    except (OSError, TypeError, ValueError) as error:
        parser.error(str(error))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
