(function attachReadableJournalCore(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaReadableJournalCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createReadableJournalCore() {
  'use strict';

  const OVERSCAN_SCREENS = 6;

  function isInCaptureBand(occurrence, clientHeight) {
    const height = Number(clientHeight || 0);
    const visibility = occurrence?.visibilityEvidence || {};
    const top = Number(visibility.wrapperTopInContainer);
    const bottom = Number(visibility.wrapperBottomInContainer);
    if (
      height <= 0 ||
      !Number.isFinite(top) ||
      !Number.isFinite(bottom) ||
      bottom < top
    ) return true;
    const overscan = height * OVERSCAN_SCREENS;
    return bottom >= -overscan && top <= height + overscan;
  }

  function normalizedRole(value) {
    return value === 'user' ? 'user' : 'assistant';
  }

  function logicalKey(occurrence) {
    const role = normalizedRole(occurrence?.role);
    const sourceId = String(
      occurrence?.sourceMessageId ?? occurrence?.sourceId ?? ''
    ).trim();
    return sourceId
      ? `${role}|source:${sourceId}`
      : `${role}|occurrence:${String(occurrence?.occurrenceId || '')}`;
  }

  function organizeEvidence(evidence = {}) {
    const batches = Array.from(evidence.batches || []);
    const occurrences = Array.from(evidence.occurrences || []);
    const batchById = new Map(batches.map(batch => [String(batch.batchId || ''), batch]));
    const nodes = new Map();
    const batchMembers = new Map();
    let geometryExcludedOccurrenceCount = 0;

    for (const occurrence of occurrences) {
      const batchId = String(occurrence.batchId || '');
      const batch = batchById.get(batchId);
      if (!isInCaptureBand(occurrence, batch?.clientHeight)) {
        geometryExcludedOccurrenceCount += 1;
        continue;
      }
      const key = logicalKey(occurrence);
      const batchIndex = Number(occurrence.batchIndex ?? batch?.batchIndex ?? 0);
      const position = Number(occurrence.positionInBatch || 0);
      const content = String(occurrence.contentMarkdown || '');
      const previous = nodes.get(key);
      if (!previous) {
        nodes.set(key, {
          key,
          role: normalizedRole(occurrence.role),
          sourceMessageId: occurrence.sourceMessageId ?? occurrence.sourceId ?? null,
          contentMarkdown: content,
          longestLength: content.length,
          maxBatchIndex: batchIndex,
          minBatchIndex: batchIndex,
          bestPosition: position,
          sightings: 1
        });
      } else {
        previous.sightings += 1;
        previous.maxBatchIndex = Math.max(previous.maxBatchIndex, batchIndex);
        previous.minBatchIndex = Math.min(previous.minBatchIndex, batchIndex);
        if (batchIndex >= previous.maxBatchIndex) previous.bestPosition = position;
        if (content.length > previous.longestLength) {
          previous.contentMarkdown = content;
          previous.longestLength = content.length;
        }
      }
      if (!batchMembers.has(batchId)) batchMembers.set(batchId, []);
      batchMembers.get(batchId).push({ key, position });
    }

    if (!nodes.size) throw new Error('current_journal_has_no_exportable_content');

    const directionalWeights = new Map();
    for (const members of batchMembers.values()) {
      const ordered = members
        .sort((left, right) => left.position - right.position)
        .filter((item, index, array) => index === 0 || item.key !== array[index - 1].key);
      for (let index = 0; index + 1 < ordered.length; index += 1) {
        const edgeKey = `${ordered[index].key}\u0000${ordered[index + 1].key}`;
        directionalWeights.set(edgeKey, (directionalWeights.get(edgeKey) || 0) + 1);
      }
    }

    const outgoing = new Map(Array.from(nodes.keys(), key => [key, new Set()]));
    const indegree = new Map(Array.from(nodes.keys(), key => [key, 0]));
    for (const [edgeKey, weight] of directionalWeights) {
      const [from, to] = edgeKey.split('\u0000');
      if (!nodes.has(from) || !nodes.has(to) || from === to) continue;
      const reverseWeight = directionalWeights.get(`${to}\u0000${from}`) || 0;
      if (weight < reverseWeight || (weight === reverseWeight && from > to)) continue;
      if (!outgoing.get(from).has(to)) {
        outgoing.get(from).add(to);
        indegree.set(to, indegree.get(to) + 1);
      }
    }

    const olderFirst = (leftKey, rightKey) => {
      const left = nodes.get(leftKey);
      const right = nodes.get(rightKey);
      return right.maxBatchIndex - left.maxBatchIndex ||
        left.bestPosition - right.bestPosition ||
        leftKey.localeCompare(rightKey);
    };
    const ready = Array.from(nodes.keys()).filter(key => indegree.get(key) === 0)
      .sort(olderFirst);
    const orderedKeys = [];
    const emitted = new Set();
    let forcedCycleBreakCount = 0;
    while (orderedKeys.length < nodes.size) {
      if (!ready.length) {
        const fallback = Array.from(nodes.keys())
          .filter(key => !emitted.has(key))
          .sort(olderFirst)[0];
        ready.push(fallback);
        forcedCycleBreakCount += 1;
      }
      const key = ready.shift();
      if (emitted.has(key)) continue;
      emitted.add(key);
      orderedKeys.push(key);
      for (const next of outgoing.get(key) || []) {
        indegree.set(next, indegree.get(next) - 1);
        if (indegree.get(next) === 0 && !emitted.has(next)) {
          ready.push(next);
          ready.sort(olderFirst);
        }
      }
    }

    const messages = orderedKeys.map(key => nodes.get(key));
    const report = messages.reduce((summary, message) => {
      if (message.role === 'user') summary.userMessageCount += 1;
      else summary.assistantMessageCount += 1;
      if (!message.contentMarkdown.trim()) summary.missingContentMessageCount += 1;
      return summary;
    }, {
      batchCount: batches.length,
      rawOccurrenceCount: occurrences.length,
      geometryExcludedOccurrenceCount,
      logicalMessageCount: messages.length,
      userMessageCount: 0,
      assistantMessageCount: 0,
      missingContentMessageCount: 0,
      forcedCycleBreakCount
    });
    return { messages, report };
  }

  function yamlString(value) {
    return JSON.stringify(String(value ?? '').replace(/[\r\n]+/g, ' '));
  }

  function serializeInspectionMarkdown(input = {}) {
    const evidence = input.evidence || {};
    const session = evidence.session || {};
    const messages = Array.from(input.messages || []);
    const report = input.report || {};
    const title = String(session.sourceTitle || '豆包对话').replace(/[\r\n]+/g, ' ');
    const header = [
      '---',
      `title: ${yamlString(`${title}（当前日志检查稿）`)}`,
      'inspection_only: true',
      'full_export_proven: false',
      `capture_status: ${yamlString(session.status || 'unknown')}`,
      `capture_in_progress: ${session.status === 'capturing'}`,
      `session_id: ${yamlString(session.sessionId || '')}`,
      `source_url: ${yamlString(session.sourceUrl || '')}`,
      `exported_at: ${yamlString(input.exportedAt || '')}`,
      `saved_batches: ${Number(report.batchCount || 0)}`,
      `raw_occurrences: ${Number(report.rawOccurrenceCount || 0)}`,
      `geometry_excluded_occurrences: ${Number(
        report.geometryExcludedOccurrenceCount || 0
      )}`,
      `logical_messages: ${Number(report.logicalMessageCount || messages.length)}`,
      `user_messages: ${Number(report.userMessageCount || 0)}`,
      `assistant_messages: ${Number(report.assistantMessageCount || 0)}`,
      `missing_content_messages: ${Number(report.missingContentMessageCount || 0)}`,
      `forced_cycle_breaks: ${Number(report.forcedCycleBreakCount || 0)}`,
      '---',
      '',
      `# ${title}`,
      '',
      '> ⚠️ 这是当前已提交日志的可读检查稿，不代表已证明全量。',
      '> 检查稿可能存在重复、缺口或局部顺序不确定。',
      `> 已保存 ${Number(report.batchCount || 0)} 批，原始证据 ${Number(
        report.rawOccurrenceCount || 0
      )} 条，整理后 ${messages.length} 条消息。`,
      ''
    ];
    const body = messages.flatMap((message, index) => [
      `## ${index + 1}. ${message.role === 'user' ? '我' : '豆包'}`,
      '',
      String(message.contentMarkdown || '').trim() ||
        '> ⚠️ 此条消息在当前日志中缺少正文。',
      ''
    ]);
    return header.concat(body).join('\n').trimEnd() + '\n';
  }

  return Object.freeze({
    OVERSCAN_SCREENS,
    isInCaptureBand,
    organizeEvidence,
    serializeInspectionMarkdown
  });
});
