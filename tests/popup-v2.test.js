const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const Popup = require('../popup.js');

function sessions() {
  return [
    {
      sessionId: 'capturing-1', sourceTitle: '<img src=x onerror=alert(1)>',
      status: 'capturing', latestRunStatus: null, updatedAt: Date.UTC(2026, 6, 17),
      batchCount: 41, occurrenceCount: 612, byteEstimate: 1536
    },
    {
      sessionId: 'failed-1', sourceTitle: '半年对话', status: 'frozen',
      latestRunStatus: 'failed', blockingReasonCodes: ['coverage_gap'],
      latestAudit: { coverage: {
        uniquePath: false, everyOccurrenceDisposed: true,
        undisposedOccurrenceCount: 0, witnessesVerified: true,
        baselineMet: true, baselineUserCount: 0, observedUserCount: 2
      }, pathDiagnostics: {
        viewportAlignment: {
          adjacentPairCount: 40, stablePairCount: 40, sameGeometryPairCount: 39,
          pixelOverlapPairCount: 38, unambiguousPairCount: 38,
          twoMessagePairCount: 30, boundarySequencePairCount: 0,
          uniqueSequencePairCount: 0, orderedSourceAnchorPairCount: 4,
          nonPixelOverlapDiagnostics: {
            analyzedPairCount: 2,
            nonOlderMovementPairCount: 1,
            viewportOrLargerMovementPairCount: 1,
            stableOrderedAnchorCandidatePairCount: 2,
            identityDiagnostics: {
              analyzedPairCount: 2,
              pairWithMissingSourceCount: 0,
              pairWithSourceReuseCount: 0,
              pairWithRoleConflictCount: 0,
              zeroReliableSharedAnchorPairCount: 0,
              oneReliableSharedAnchorPairCount: 0,
              multipleReliableSharedAnchorPairCount: 2,
              reliableSharedAnchorCount: 8,
              stableContentSharedAnchorCount: 7,
              changedContentSharedAnchorCount: 1,
              reversedSharedAnchorPairCount: 0,
              boundarySpansSharedAnchorPairCount: 2
            }
          },
          changedSourceContentDiagnostics: {
            analyzedPairCount: 39,
            changedSourceAnchorPairCount: 4,
            changedSourceAnchorCount: 8,
            userChangedSourceAnchorCount: 1,
            assistantChangedSourceAnchorCount: 7,
            stableContextProvenCount: 8,
            normalizedEqualCount: 1,
            containmentCount: 5,
            markdownUnitOverlapCount: 1,
            incompatibleCount: 1
          },
          failedSequenceDiagnostics: {
            failedSequencePairCount: 4,
            assistantAssistantBoundaryPairCount: 3,
            userUserBoundaryPairCount: 0,
            userAssistantBoundaryPairCount: 1,
            assistantUserBoundaryPairCount: 0,
            unknownBoundaryPairCount: 0,
            oneMessageExactPairCount: 0,
            assistantUnitOverlapPairCount: 2,
            assistantContainmentPairCount: 1,
            samePreviousAnchorPairCount: 2,
            assistantOverlapSameAnchorPairCount: 2,
            boundaryGapDiagnostics: {
              geometryAvailablePairCount: 4,
              invalidGeometryPairCount: 0,
              negativeGapPairCount: 0,
              nonnegativeGapPairCount: 4,
              gapAtMost16PairCount: 1,
              gapAtMost64PairCount: 4,
              gapAtMost128PairCount: 4,
              gapAtMost256PairCount: 4,
              minNonnegativeGapPx: 8,
              maxNonnegativeGapPx: 42,
              assistantAssistantGeometryPairCount: 1,
              assistantUserGeometryPairCount: 3,
              assistantAssistantMaxNonnegativeGapPx: 30,
              assistantUserMaxNonnegativeGapPx: 42
            },
            contentRootGapDiagnostics: {
              protocol2PairCount: 4,
              missingProtocolPairCount: 0,
              contentRootGeometryPairCount: 3,
              wrapperFallbackPairCount: 1,
              invalidGeometryPairCount: 0,
              negativeGapPairCount: 1,
              nonnegativeGapPairCount: 2,
              gapAtMost16PairCount: 1,
              gapAtMost64PairCount: 2,
              gapAtMost128PairCount: 2,
              gapAtMost256PairCount: 2,
              minNonnegativeGapPx: 10,
              maxNonnegativeGapPx: 30,
              assistantAssistantGeometryPairCount: 1,
              assistantUserGeometryPairCount: 2,
              assistantAssistantMaxNonnegativeGapPx: 30,
              assistantUserMaxNonnegativeGapPx: 10
            },
            identityDiagnostics: {
              analyzedPairCount: 4,
              pairWithMissingSourceCount: 1,
              pairWithSourceReuseCount: 2,
              pairWithRoleConflictCount: 1,
              zeroReliableSharedAnchorPairCount: 1,
              oneReliableSharedAnchorPairCount: 2,
              multipleReliableSharedAnchorPairCount: 1,
              reliableSharedAnchorCount: 5,
              stableContentSharedAnchorCount: 3,
              changedContentSharedAnchorCount: 2,
              reversedSharedAnchorPairCount: 1,
              boundarySpansSharedAnchorPairCount: 3,
              sourceMessageId: 'secret-popup-source',
              contentSha256: 'secret-popup-hash',
              privateText: 'PRIVATE POPUP TEXT'
            }
          }
        },
        topology: {
          identityComponentCount: 90, ambiguousChoiceCount: 2,
          maxParallelChoiceCount: 3
        }
      } },
      updatedAt: Date.UTC(2026, 6, 16), batchCount: 90,
      occurrenceCount: 1800, byteEstimate: 2 * 1024 * 1024
    },
    {
      sessionId: 'verified-1', sourceTitle: '已验证对话', status: 'frozen',
      latestRunStatus: 'verified', updatedAt: Date.UTC(2026, 6, 15),
      batchCount: 12, occurrenceCount: 100, byteEstimate: 2048
    }
  ];
}

test('journal rows safely show title, status, time, counts, and storage estimate', () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  Popup.renderJournalList(list, sessions(), {});

  assert.equal(list.querySelectorAll('.journal-row').length, 3);
  assert.equal(list.querySelector('img'), null);
  assert.match(list.textContent, /<img src=x onerror=alert\(1\)>/);
  assert.match(list.textContent, /采集中/);
  assert.match(list.textContent, /校验失败/);
  assert.match(list.textContent, /已验证/);
  assert.match(list.textContent, /41 批/);
  assert.match(list.textContent, /612 条证据/);
  assert.match(list.textContent, /1\.5 KB/);
  assert.match(list.textContent, /2\.0 MB/);
  assert.match(list.textContent, /2026/);
});

test('every journal status can export its current readable snapshot', async () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  const downloaded = [];
  Popup.renderJournalList(list, sessions(), {
    onDownloadCurrent: async sessionId => downloaded.push(sessionId)
  });

  assert.equal(list.querySelectorAll('[data-action="download-current"]').length, 3);
  list.querySelector(
    '[data-session-row="failed-1"] [data-action="download-current"]'
  ).click();
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.deepEqual(downloaded, ['failed-1']);
});

test('capturing journal status names its persisted resume phase', () => {
  assert.equal(Popup.journalStatusLabel({
    status: 'capturing', capturePhase: 'locating_checkpoint'
  }), '定位检查点');
  assert.equal(Popup.journalStatusLabel({
    status: 'capturing', capturePhase: 'capturing_gap'
  }), '补采缺口');
  assert.equal(Popup.journalStatusLabel({
    status: 'capturing', capturePhase: 'awaiting_top_confirmation'
  }), '等待确认第一条');
});

test('failed journals stay visible and offer reprocess without requiring rescroll', () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  Popup.renderJournalList(list, sessions(), {});
  const failed = list.querySelector('[data-session-row="failed-1"]');

  assert.ok(failed);
  assert.ok(failed.querySelector('[data-action="reprocess"]'));
  assert.equal(failed.querySelector('[data-action="resume"]'), null);
  assert.match(failed.textContent, /唯一路径未证明/);
  assert.match(failed.textContent, /批次链 0\/40/);
  assert.match(failed.textContent, /稳定 40/);
  assert.match(failed.textContent, /几何 39/);
  assert.match(failed.textContent, /像素 38/);
  assert.match(failed.textContent, /双消息 30/);
  assert.match(failed.textContent, /序列 0/);
  assert.match(failed.textContent, /来源锚点证明 4/);
  assert.match(failed.textContent, /并行分叉 2/);
  assert.match(failed.textContent, /非像素边界 2/);
  assert.match(failed.textContent, /非向旧历史 1/);
  assert.match(failed.textContent, /跨视口 1/);
  assert.match(failed.textContent, /稳定锚点候选 2/);
  assert.match(failed.textContent, /非像素可靠锚点 8/);
  assert.match(failed.textContent, /非像素正文稳定 7/);
  assert.match(failed.textContent, /非像素正文变化 1/);
  assert.match(failed.textContent, /变化正文 8/);
  assert.match(failed.textContent, /上下文证明 8/);
  assert.match(failed.textContent, /用户变化 1/);
  assert.match(failed.textContent, /AI变化 7/);
  assert.match(failed.textContent, /归一相同 1/);
  assert.match(failed.textContent, /包含 5/);
  assert.match(failed.textContent, /段落可接 1/);
  assert.match(failed.textContent, /不兼容 1/);
  assert.match(failed.textContent, /序列失败 4/);
  assert.match(failed.textContent, /AI\/AI 3/);
  assert.match(failed.textContent, /用户\/AI 1/);
  assert.match(failed.textContent, /单条相同 0/);
  assert.match(failed.textContent, /段落重叠 2/);
  assert.match(failed.textContent, /包含 1/);
  assert.match(failed.textContent, /同锚点 2/);
  assert.match(failed.textContent, /重叠且同锚点 2/);
  assert.match(failed.textContent, /边界几何 4\/4/);
  assert.match(failed.textContent, /非负间距 4/);
  assert.match(failed.textContent, /负间距 0/);
  assert.match(failed.textContent, /≤16px 1/);
  assert.match(failed.textContent, /≤64px 4/);
  assert.match(failed.textContent, /≤128px 4/);
  assert.match(failed.textContent, /≤256px 4/);
  assert.match(failed.textContent, /范围 8–42px/);
  assert.match(failed.textContent, /AI\/AI最大 30px/);
  assert.match(failed.textContent, /AI\/用户最大 42px/);
  assert.match(failed.textContent, /正文协议 4\/4/);
  assert.match(failed.textContent, /强正文 3/);
  assert.match(failed.textContent, /包装回退 1/);
  assert.match(failed.textContent, /正文无效 0/);
  assert.match(failed.textContent, /正文非负 2/);
  assert.match(failed.textContent, /正文负间距 1/);
  assert.match(failed.textContent, /正文≤16px 1/);
  assert.match(failed.textContent, /正文≤64px 2/);
  assert.match(failed.textContent, /正文≤128px 2/);
  assert.match(failed.textContent, /正文≤256px 2/);
  assert.match(failed.textContent, /正文范围 10–30px/);
  assert.match(failed.textContent, /正文AI\/AI最大 30px/);
  assert.match(failed.textContent, /正文AI\/用户最大 10px/);
  assert.match(failed.textContent, /身份诊断 4/);
  assert.match(failed.textContent, /缺失来源 1/);
  assert.match(failed.textContent, /来源复用 2/);
  assert.match(failed.textContent, /角色冲突 1/);
  assert.match(failed.textContent, /无可靠锚点 1/);
  assert.match(failed.textContent, /单可靠锚点 2/);
  assert.match(failed.textContent, /多可靠锚点 1/);
  assert.match(failed.textContent, /可靠锚点总数 5/);
  assert.match(failed.textContent, /正文稳定 3/);
  assert.match(failed.textContent, /正文变化 2/);
  assert.match(failed.textContent, /顺序反转 1/);
  assert.match(failed.textContent, /边界跨锚点 3/);
  assert.doesNotMatch(
    failed.textContent,
    /secret-popup|PRIVATE POPUP|sourceMessageId|contentSha256/
  );
});

test('journal actions show an immediate pending state until reprocess settles', async () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  Popup.renderJournalList(list, [sessions()[1]], {
    onReprocess: () => pending
  });
  const button = list.querySelector('[data-action="reprocess"]');

  button.click();
  await Promise.resolve();

  assert.equal(button.disabled, true);
  assert.equal(button.textContent, '处理中…');
  finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, '重新整理');
});

test('popup status remains visible outside whichever view is currently hidden', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'popup.html'), 'utf8');
  const dom = new JSDOM(html);
  const status = dom.window.document.getElementById('statusMsg');

  assert.equal(status.parentElement.classList.contains('container'), true);
});

test('journal action failures are reported and the button becomes usable again', async () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  let reported = null;
  Popup.renderJournalList(list, [sessions()[1]], {
    onReprocess: async () => { throw new Error('page_action_failed'); },
    onActionError: error => { reported = error.message; }
  });
  const button = list.querySelector('[data-action="reprocess"]');

  button.click();
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(reported, 'page_action_failed');
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, '重新整理');
});

test('single journal deletion requires a second explicit click', async () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  const deleted = [];
  Popup.renderJournalList(list, [sessions()[0]], {
    onDelete: async sessionId => deleted.push(sessionId)
  });
  const button = list.querySelector('[data-action="delete"]');

  button.click();
  await Promise.resolve();
  assert.deepEqual(deleted, []);
  assert.equal(button.textContent, '确认删除');
  button.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(deleted, ['capturing-1']);
});

test('verified export never deletes its permanent journal', async () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  const exported = [];
  const deleted = [];
  Popup.renderJournalList(list, [sessions()[2]], {
    onExport: async sessionId => exported.push(sessionId),
    onDelete: async sessionId => deleted.push(sessionId)
  });

  list.querySelector('[data-action="export"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(exported, ['verified-1']);
  assert.deepEqual(deleted, []);
  assert.ok(list.querySelector('[data-session-row="verified-1"]'));
});

test('verified frozen journal can revoke a false top without exposing stale export after reopen', async () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  const reopened = [];
  Popup.renderJournalList(list, [sessions()[2]], {
    onReopen: async sessionId => reopened.push(sessionId)
  });

  const reopen = list.querySelector('[data-action="reopen"]');
  assert.ok(reopen);
  reopen.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(reopened, ['verified-1']);

  Popup.renderJournalList(list, [{
    ...sessions()[2],
    status: 'capturing',
    reopenReasonCode: 'false_dom_top_after_page_freeze'
  }], {});
  const resumed = list.querySelector('[data-session-row="verified-1"]');
  assert.match(resumed.textContent, /采集中/);
  assert.ok(resumed.querySelector('[data-action="resume"]'));
  assert.equal(resumed.querySelector('[data-action="export"]'), null);
  assert.equal(resumed.querySelector('[data-action="reopen"]'), null);
});

test('pending top journal requires double confirmation of the visible first message', async () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  const confirmed = [];
  Popup.renderJournalList(list, [{
    ...sessions()[0],
    capturePhase: 'awaiting_top_confirmation',
    topConfirmationPending: { kind: 'dom_top_requires_confirmation', batchIndex: 41 }
  }], {
    onConfirmTop: async sessionId => confirmed.push(sessionId)
  });
  const button = list.querySelector('[data-action="confirm-top"]');

  assert.ok(button);
  button.click();
  await Promise.resolve();
  assert.deepEqual(confirmed, []);
  assert.match(button.textContent, /确定这是第一条/);
  button.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(confirmed, ['capturing-1']);
});

test('top confirmation is hidden outside the awaiting confirmation phase', () => {
  const dom = new JSDOM('<div id="list"></div>');
  const list = dom.window.document.getElementById('list');
  Popup.renderJournalList(list, [{
    ...sessions()[0],
    capturePhase: 'locating_checkpoint',
    topConfirmationPending: { kind: 'dom_top_requires_confirmation', batchIndex: 41 }
  }], {});

  assert.equal(list.querySelector('[data-action="confirm-top"]'), null);
  assert.ok(list.querySelector('[data-action="resume"]'));
});

test('delete-all control also requires two explicit clicks', async () => {
  const dom = new JSDOM('<button id="deleteAll">删除全部</button>');
  const button = dom.window.document.getElementById('deleteAll');
  let count = 0;
  Popup.bindDoubleConfirmation(button, async () => { count += 1; }, {
    idleLabel: '删除全部', confirmLabel: '确认删除全部'
  });

  button.click();
  await Promise.resolve();
  assert.equal(count, 0);
  assert.equal(button.textContent, '确认删除全部');
  button.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(count, 1);
});

test('export view keeps only primary export and journal actions', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'popup.html'), 'utf8');
  const dom = new JSDOM(html);
  const document = dom.window.document;
  const actions = document.querySelector('.export-actions');

  assert.ok(actions);
  assert.deepEqual(
    Array.from(actions.querySelectorAll('button')).map(button => button.id),
    ['doExportBtn', 'journalBtn']
  );
  assert.equal(document.getElementById('startSegmentedExportBtn'), null);
  assert.equal(document.getElementById('refreshTasksBtn'), null);
  assert.equal(document.getElementById('taskList'), null);
  assert.equal(document.getElementById('diagnoseVirtualListBtn'), null);
  assert.equal(document.getElementById('virtualListProbeResult'), null);
  assert.equal(document.getElementById('diagnoseCoordinateRecoveryBtn'), null);
  assert.equal(document.getElementById('coordinateRecoveryProbeResult'), null);
});

test('coordinate recovery formatter shows only bounded anonymous evidence', () => {
  const text = Popup.formatCoordinateRecoveryProbe({
    classification: 'recovery_verified',
    reasonCode: null,
    addedHeight: 7880,
    candidateTop: 8048,
    observedTop: 8048,
    positionErrorPx: 0,
    observationElapsedMs: 750,
    sharedAnchorCount: 2,
    restored: true,
    sourceId: 'secret-id',
    contentMarkdown: 'secret-text'
  });

  assert.match(text, /recovery_verified/);
  assert.match(text, /候选 8048px/);
  assert.match(text, /匿名锚点 2/);
  assert.match(text, /观察 750ms/);
  assert.equal(text.includes('secret-id'), false);
  assert.equal(text.includes('secret-text'), false);
});

test('popup coordinate recovery diagnostic sends only its dedicated action', async () => {
  const dom = new JSDOM(
    '<button id="diagnoseCoordinateRecoveryBtn"></button>' +
    '<pre id="coordinateRecoveryProbeResult" hidden></pre>'
  );
  const calls = [];
  const result = await Popup.diagnoseCoordinateRecovery({
    documentApi: dom.window.document,
    getCurrentTab: async () => ({ id: 8, url: 'https://www.doubao.com/chat/abc' }),
    bootstrap: { injectV2Support: async (_chrome, id) => calls.push(['inject', id]) },
    chromeApi: {
      tabs: {
        sendMessage: async (id, request) => {
          calls.push(['message', id, request]);
          return {
            ok: true,
            result: {
              classification: 'recovery_verified', addedHeight: 7880,
              candidateTop: 8048, observedTop: 8048, positionErrorPx: 0,
              sharedAnchorCount: 2, restored: true
            }
          };
        }
      }
    },
    status: { show: message => calls.push(['status', message]) }
  });

  assert.equal(result.classification, 'recovery_verified');
  assert.deepEqual(calls[2], [
    'message', 8, { action: 'diagnoseCoordinateRecovery', payload: {} }
  ]);
  assert.match(
    dom.window.document.getElementById('coordinateRecoveryProbeResult').textContent,
    /候选 8048px/
  );
});

test('probe formatter shows aggregates without private evidence', () => {
  const text = Popup.formatVirtualListProbe({
    classification: 'coordinate_rebase',
    scrollDeltaPx: -120,
    beforeWrapperCount: 6,
    afterWrapperCount: 6,
    sharedSourceCount: 4,
    beforeOnlySourceCount: 2,
    afterOnlySourceCount: 2,
    contentResidualMaxPx: 184,
    transformChanged: true,
    restored: true,
    privateId: 'secret-id',
    contentMarkdown: 'secret-text',
    reasonCode: 'secret-reason with text'
  });

  assert.match(text, /coordinate_rebase/);
  assert.match(text, /滚动 -120px/);
  assert.match(text, /正文残差最大 184px/);
  assert.equal(text.includes('secret-id'), false);
  assert.equal(text.includes('secret-text'), false);
  assert.equal(text.includes('secret-reason'), false);
});

test('popup diagnostic injects v2 support, sends one action and renders the result', async () => {
  const dom = new JSDOM(
    '<button id="diagnoseVirtualListBtn"></button>' +
    '<pre id="virtualListProbeResult" hidden></pre>'
  );
  const calls = [];
  const result = await Popup.diagnoseVirtualList({
    documentApi: dom.window.document,
    getCurrentTab: async () => ({ id: 7, url: 'https://www.doubao.com/chat/abc' }),
    bootstrap: {
      injectV2Support: async (_chrome, id) => calls.push(['inject', id])
    },
    chromeApi: {
      tabs: {
        sendMessage: async (id, request) => {
          calls.push(['message', id, request]);
          return {
            ok: true,
            result: {
              classification: 'normal_translation',
              scrollDeltaPx: -120,
              beforeWrapperCount: 2,
              afterWrapperCount: 2,
              sharedSourceCount: 2,
              beforeOnlySourceCount: 0,
              afterOnlySourceCount: 0,
              contentResidualMaxPx: 0,
              transformChanged: false,
              restored: true,
              restoreErrorPx: 0
            }
          };
        }
      }
    },
    status: { show: message => calls.push(['status', message]) }
  });

  assert.equal(result.classification, 'normal_translation');
  assert.deepEqual(calls[2], [
    'message', 7, { action: 'diagnoseVirtualList', payload: {} }
  ]);
  assert.equal(dom.window.document.getElementById('virtualListProbeResult').hidden, false);
  assert.match(
    dom.window.document.getElementById('virtualListProbeResult').textContent,
    /normal_translation/
  );
});

function segmentedTask(input = {}) {
  return {
    taskId: 'task-1',
    sourceTitle: '<img src=x onerror=alert(1)>',
    status: 'waiting_manual_handoff',
    handoffStatus: 'waiting',
    handoffMatchedTurnCount: 1,
    segmentCount: 1,
    segments: [{
      sessionId: 'segment-1', segmentIndex: 0, completeTurnCount: 600,
      segmentStopReason: 'turn_limit', segmentStatus: 'complete'
    }],
    ...input
  };
}

test('task row exposes segment download and guarded continuation', () => {
  const dom = new JSDOM('<div id="tasks"></div>');
  const container = dom.window.document.getElementById('tasks');
  Popup.renderTaskList(container, [segmentedTask()], {});

  assert.equal(container.querySelector('img'), null);
  assert.match(container.textContent, /<img src=x onerror=alert\(1\)>/);
  assert.match(container.textContent, /600 轮/);
  assert.match(container.textContent, /已找到 1\/5 轮/);
  assert.equal(
    container.querySelector('[data-action="download-segment"]').disabled,
    false
  );
  assert.equal(
    container.querySelector('[data-action="continue-segment"]').disabled,
    true
  );
});

test('verified handoff enables continuation and completed task enables full download', () => {
  const dom = new JSDOM('<div id="tasks"></div>');
  const container = dom.window.document.getElementById('tasks');
  Popup.renderTaskList(container, [segmentedTask({
    handoffStatus: 'ready', handoffMatchedTurnCount: 5
  })], {});
  assert.equal(
    container.querySelector('[data-action="continue-segment"]').disabled,
    false
  );

  Popup.renderTaskList(container, [segmentedTask({ status: 'complete' })], {});
  assert.ok(container.querySelector('[data-action="download-task"]'));
});
