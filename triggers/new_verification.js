'use strict';

const { mapLenzError } = require('../lib/errors');
const { lenzClient, CALL_TIMEOUT_MS } = require('../client');
const { isObject, modifiedAtFrom, toLegacyVerdict, extractVerificationId } = require('../lib/shapes');

// A list item as this trigger has always emitted it. The API says
// `completed_at`; this output has always said `modified_at` (set only when the
// completion fell on a later UTC day than the creation, else null), so the
// item takes that key, computed by that rule, in the same place.
const asOutputItem = (item) => {
  if (!isObject(item) || !('completed_at' in item)) return item;
  const out = {};
  for (const [key, value] of Object.entries(item)) {
    if (key === 'completed_at') out.modified_at = modifiedAtFrom(item);
    else out[key] = value;
  }
  return out;
};

// GET /checks caps page_size at 100. Zapier polls page 1 every 1-15 minutes,
// so requesting 100 minimizes the risk of losing older completions between
// polls.
const PAGE_SIZE = 100;

// GET /checks returns check-level summaries without per-statement findings.
// Hydrate the newest completed fact checks via GET /checks/{check_id} within
// Zapier's step budget so existing Zaps filtering on `claim` and legacy
// `verdict` (`True`..`False` / `No Public Record`) continue working.
const HYDRATE_LIMIT = 15;
const HYDRATE_CONCURRENCY = 5;
const MIN_HYDRATE_BUDGET_MS = 2000;

const hydrateDetails = async (client, items, deadline) => {
  const details = new Map();
  if (typeof client.getCheck !== 'function') return details;
  const targets = items
    .filter((item) => isObject(item) && typeof item.check_id === 'string' && item.check_id && !item.claim && !item.verdict)
    .slice(0, HYDRATE_LIMIT);
  if (targets.length === 0) return details;

  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < MIN_HYDRATE_BUDGET_MS) return;
      const item = targets[cursor];
      cursor += 1;
      try {
        const detail = await client.getCheck(item.check_id, { timeoutMs: Math.min(remainingMs, 5000) });
        if (isObject(detail)) details.set(item.check_id, detail);
      } catch (_err) {
        // Best-effort hydration: keep the summary item if one detail read fails.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(HYDRATE_CONCURRENCY, targets.length) }, worker));
  return details;
};

const firstFactFinding = (detail) => {
  if (!isObject(detail) || !Array.isArray(detail.findings)) return null;
  return (
    detail.findings.find((f) => isObject(f) && f.verifier === 'fact' && f.status === 'completed') ||
    detail.findings.find((f) => isObject(f) && f.status === 'completed') ||
    null
  );
};

// Polling trigger over canonical GET /checks (verifier: "fact", status: "completed").
// Preserves the `new_verification` key, aliases `check_id` to `id` /
// `verification_id` (preferring an actual verification ID when available), and
// hydrates `claim` + legacy `verdict` from the check's primary fact finding.
const perform = async (z, bundle) => {
  const startedAt = Date.now();
  const deadline = startedAt + CALL_TIMEOUT_MS;
  const client = lenzClient(bundle);
  const result = await client
    .request({
      method: 'GET',
      path: '/checks',
      query: { page: 1, page_size: PAGE_SIZE, status: 'completed', verifier: 'fact' },
    })
    .catch((err) => mapLenzError(z, err));

  const items = Array.isArray(result && result.items) ? result.items : [];
  const details = await hydrateDetails(client, items, deadline);

  return items.map(asOutputItem).map((item) => {
    const row = isObject(item) ? item : {};
    const checkId = row.check_id || '';
    const detail = details.get(checkId);
    const finding = firstFactFinding(detail);
    const fact = finding && isObject(finding.fact) ? finding.fact : {};
    const suggestion = finding && isObject(finding.suggestion) ? finding.suggestion : {};
    const url = row.url || fact.url || '';
    const verificationId = row.verification_id || fact.verification_id || extractVerificationId(url) || checkId;
    const rationale = (finding && finding.rationale) || '';

    const out = {
      id: checkId,
      verification_id: verificationId,
      ...row,
      claim: row.claim || (finding && finding.statement) || '',
      verdict: toLegacyVerdict(row.verdict || (finding && finding.verdict) || ''),
      confidence: row.confidence || (finding && finding.confidence) || '',
      lenz_score: row.lenz_score ?? null,
      key_finding: row.key_finding || rationale,
      executive_summary: row.executive_summary || rationale,
      suggested_rewrite: row.suggested_rewrite || suggestion.rewrite || '',
      url,
      created_at: row.created_at || '',
      language: row.language || '',
    };
    if (!('modified_at' in out)) {
      out.modified_at = null;
    }
    delete out.domain;
    delete out.entities;
    return out;
  });
};

module.exports = {
  key: 'new_verification',
  noun: 'Verification',
  display: {
    label: 'New Verification Completed',
    description: 'Deprecated: use Check Statements or Review a Draft instead. Triggers when a verification finishes.',
    hidden: true,
  },
  operation: {
    type: 'polling',
    perform,
    sample: {
      id: 'ab12cd34',
      verification_id: 'ab12cd34',
      check_id: 'ab12cd34',
      verifier: 'fact',
      status: 'completed',
      result: 'clean',
      claim: 'The Eiffel Tower is 330 metres tall.',
      verdict: 'True',
      confidence: 'high',
      lenz_score: 9,
      key_finding: 'Official Eiffel Tower figures confirm a current height of 330 metres.',
      executive_summary: 'Confirmed by multiple official sources.',
      suggested_rewrite: '',
      created_at: '2026-07-14T12:00:00Z',
      modified_at: null,
      url: 'https://lenz.io/workbench/ab12cd34',
      language: 'en',
    },
    outputFields: [
      { key: 'id', label: 'ID' },
      { key: 'verification_id', label: 'Verification ID' },
      { key: 'claim', label: 'Claim' },
      { key: 'verdict', label: 'Verdict' },
      { key: 'confidence', label: 'Confidence' },
      { key: 'lenz_score', label: 'Lenz Score', type: 'integer' },
      { key: 'key_finding', label: 'Key Finding' },
      { key: 'executive_summary', label: 'Executive Summary' },
      { key: 'suggested_rewrite', label: 'Suggested Rewrite (not verified)' },
      { key: 'url', label: 'Lenz Page' },
      { key: 'created_at', label: 'Created At', type: 'datetime' },
    ],
  },
};
