const test = require('node:test');
const assert = require('node:assert/strict');

const Core = require('../readable-journal-core.js');

test('orders old batches first and filters only remote retained DOM evidence', () => {
  const result = Core.organizeEvidence({
    session: { sessionId: 's1', status: 'capturing' },
    batches: [
      { batchId: 'new', batchIndex: 0, clientHeight: 600 },
      { batchId: 'old', batchIndex: 1, clientHeight: 600 }
    ],
    occurrences: [
      {
        occurrenceId: 'u2', batchId: 'new', batchIndex: 0, positionInBatch: 0,
        role: 'user', sourceMessageId: 'u2', contentMarkdown: '新问题',
        visibilityEvidence: { wrapperTopInContainer: 20, wrapperBottomInContainer: 80 }
      },
      {
        occurrenceId: 'u1', batchId: 'old', batchIndex: 1, positionInBatch: 0,
        role: 'user', sourceMessageId: 'u1', contentMarkdown: '旧问题',
        visibilityEvidence: { wrapperTopInContainer: 20, wrapperBottomInContainer: 80 }
      },
      {
        occurrenceId: 'stale', batchId: 'old', batchIndex: 1, positionInBatch: 1,
        role: 'assistant', sourceMessageId: 'stale', contentMarkdown: '滞留底部',
        visibilityEvidence: {
          wrapperTopInContainer: 900000, wrapperBottomInContainer: 900100
        }
      }
    ]
  });

  assert.deepEqual(result.messages.map(item => item.contentMarkdown), ['旧问题', '新问题']);
  assert.equal(result.report.geometryExcludedOccurrenceCount, 1);
});

test('keeps separate idless repeated user turns and missing geometry', () => {
  const result = Core.organizeEvidence({
    session: { sessionId: 's2', status: 'failed' },
    batches: [{ batchId: 'b', batchIndex: 0, clientHeight: 600 }],
    occurrences: [
      {
        occurrenceId: 'one', batchId: 'b', batchIndex: 0, positionInBatch: 0,
        role: 'user', contentMarkdown: '继续'
      },
      {
        occurrenceId: 'two', batchId: 'b', batchIndex: 0, positionInBatch: 1,
        role: 'user', contentMarkdown: '继续'
      }
    ]
  });

  assert.equal(result.messages.length, 2);
  assert.deepEqual(result.messages.map(item => item.contentMarkdown), ['继续', '继续']);
});

test('serializes a risk-labelled inspection draft with counts and missing-body warning', () => {
  const markdown = Core.serializeInspectionMarkdown({
    evidence: {
      session: {
        sessionId: 's3', sourceTitle: '半年对话',
        sourceUrl: 'https://www.doubao.com/chat/x', status: 'capturing'
      }
    },
    messages: [
      { role: 'user', contentMarkdown: '问题' },
      { role: 'assistant', contentMarkdown: '' }
    ],
    report: {
      batchCount: 3, rawOccurrenceCount: 9, geometryExcludedOccurrenceCount: 2,
      logicalMessageCount: 2, userMessageCount: 1, assistantMessageCount: 1,
      missingContentMessageCount: 1, forcedCycleBreakCount: 0
    },
    exportedAt: '2026-07-24T00:00:00.000Z'
  });

  assert.match(markdown, /inspection_only: true/);
  assert.match(markdown, /full_export_proven: false/);
  assert.match(markdown, /capture_status: "capturing"/);
  assert.match(markdown, /saved_batches: 3/);
  assert.match(markdown, /可能存在重复、缺口或局部顺序不确定/);
  assert.match(markdown, /## 1\. 我/);
  assert.match(markdown, /## 2\. 豆包/);
  assert.match(markdown, /缺少正文/);
});
