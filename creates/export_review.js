'use strict';

const { LenzError } = require('lenz-io');
const { mapLenzError } = require('../lib/errors');
const { lenzClient } = require('../client');

// The only format the API exports today (lenz-io ReviewExportFormat).
const FORMAT = 'docx';

// What the editor's Test returns: no review is read and no file is stored, so
// a Test click never needs a finished review. Every declared field is here so
// it can be mapped.
const SAMPLE = {
  review_id: 'rev_9f2c1a',
  file: 'https://zapier.com/engine/hydrate/sample/report-checked-by-lenz.docx',
  filename: 'report (checked by Lenz).docx',
  content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  format: FORMAT,
  source: 'original',
};

const halt = (z, message) => {
  throw new z.errors.HaltedError(message);
};

const perform = async (z, bundle) => {
  const isSample = Boolean(bundle.meta && bundle.meta.isLoadingSample);
  const raw = bundle.inputData && bundle.inputData.review_id;
  const reviewId = typeof raw === 'string' ? raw.trim() : '';

  if (isSample) return structuredClone(SAMPLE);
  if (!reviewId) halt(z, 'Review ID is required.');

  let exported;
  try {
    exported = await lenzClient(bundle).exportReview(reviewId, { format: FORMAT });
  } catch (err) {
    const status = err instanceof LenzError ? Number(err.statusCode) : 0;
    // Each is a state of the review, not a fault: retrying the same step
    // gives the same answer, so it halts instead of counting as an error.
    if (status === 409) {
      halt(
        z,
        `Review ${reviewId} has no annotated document to export: it has not finished yet, or Lenz flagged nothing to mark in it. ` +
          'Export it after Review a Draft or New Review Completed reports it completed.',
      );
    }
    if (status === 404 || status === 410) {
      halt(z, `No review ${reviewId} that this connection can read: the Review ID is wrong, or the review has expired.`);
    }
    return mapLenzError(z, err);
  }

  const bytes = Buffer.from(exported.data);
  const file = await z.stashFile(bytes, bytes.length, exported.filename, exported.content_type);
  return {
    review_id: reviewId,
    file,
    filename: exported.filename || '',
    content_type: exported.content_type || '',
    format: exported.format || FORMAT,
    // `original`: the uploaded file, annotated in place. `rebuilt`: a document
    // Lenz built from the draft's text. Empty when the API does not say.
    source: exported.source || '',
  };
};

module.exports = {
  key: 'export_review',
  noun: 'Annotated Document',
  display: {
    label: 'Export Annotated Review',
    description:
      'Exports a completed review as a Word document (.docx) with the findings marked in the text, as a file the next step can attach to an email or save to Drive.',
  },
  operation: {
    inputFields: [
      {
        key: 'review_id',
        label: 'Review ID',
        type: 'string',
        required: true,
        helpText:
          'The Review ID of a completed review, as Review a Draft, Find Review or New Review Completed returns it. Lenz marks the uploaded file itself when it can, and otherwise builds a document from the reviewed text; Source says which ("original" or "rebuilt").',
      },
    ],
    perform,
    sample: SAMPLE,
    outputFields: [
      { key: 'review_id', label: 'Review ID' },
      { key: 'file', label: 'File', type: 'file' },
      { key: 'filename', label: 'Filename' },
      { key: 'content_type', label: 'Content Type' },
      { key: 'format', label: 'Format' },
      { key: 'source', label: 'Source' },
    ],
  },
};
