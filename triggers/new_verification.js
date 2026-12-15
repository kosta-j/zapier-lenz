'use strict';

const { mapLenzError } = require('../lib/errors');
const { lenzClient } = require('../client');
const { isObject, modifiedAtFrom } = require('../lib/shapes');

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

// Polling trigger over canonical GET /checks (status: "completed").
// Preserves the `new_verification` key and aliases `check_id` to `id` and
// `verification_id` so existing Zaps keep deduping and running without changes.
const perform = async (z, bundle) => {
  const client = lenzClient(bundle);
  const result = await client
    .request({
      method: 'GET',
      path: '/checks',
      query: { page: 1, page_size: PAGE_SIZE, status: 'completed' },
    })
    .catch((err) => mapLenzError(z, err));

  const items = Array.isArray(result && result.items) ? result.items : [];
  return items.map(asOutputItem).map((item) => {
    const row = isObject(item) ? item : {};
    const checkId = row.check_id || '';
    const out = {
      id: checkId,
      verification_id: checkId,
      ...row,
      claim: row.claim || '',
      verdict: row.verdict || row.result || '',
      confidence: row.confidence || '',
      lenz_score: row.lenz_score ?? null,
      key_finding: row.key_finding || '',
      executive_summary: row.executive_summary || '',
      suggested_rewrite: row.suggested_rewrite || '',
      url: row.url || '',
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
