const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const Adapter = require('../doubao-adapter.js');
const Core = require('../chat-export-core.js');

function withDocument(html, callback) {
  const previousDocument = global.document;
  const previousWindow = global.window;
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  global.document = dom.window.document;
  global.window = dom.window;
  const scrollRoot = dom.window.document.querySelector('main');
  if (scrollRoot) {
    Object.defineProperties(scrollRoot, {
      clientHeight: { configurable: true, value: 500 },
      scrollHeight: { configurable: true, value: 1000 }
    });
  }
  try {
    return callback();
  } finally {
    global.document = previousDocument;
    global.window = previousWindow;
    dom.window.close();
  }
}

function setRect(element, { top, bottom, left = 0, right = 800 }) {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top,
      bottom,
      left,
      right,
      width: right - left,
      height: bottom - top,
      x: left,
      y: top,
      toJSON: () => ({ top, bottom, left, right })
    })
  });
}

test('virtual-list probe snapshot exposes anonymous structure but never message text', () => {
  const snapshot = withDocument(`
    <main>
      <article data-message-id="private-user" data-testid="send_message">
        <div data-testid="message_text_content">不能读取的用户正文</div>
      </article>
      <div class="translated">
        <article data-message-id="private-ai">
          <div class="flow-markdown-body">不能读取的AI正文</div>
        </article>
      </div>
    </main>
  `, () => {
    const scroll = document.querySelector('main');
    Object.defineProperties(scroll, {
      scrollTop: { configurable: true, writable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1600 },
      clientHeight: { configurable: true, value: 600 }
    });
    setRect(scroll, { top: 100, bottom: 700, left: 0, right: 900 });
    setRect(document.querySelector('[data-message-id="private-user"]'),
      { top: 140, bottom: 200, left: 600, right: 880 });
    setRect(document.querySelector('[data-testid="message_text_content"]'),
      { top: 150, bottom: 190, left: 610, right: 870 });
    setRect(document.querySelector('[data-message-id="private-ai"]'),
      { top: 240, bottom: 420, left: 20, right: 880 });
    setRect(document.querySelector('.flow-markdown-body'),
      { top: 250, bottom: 400, left: 30, right: 870 });
    document.querySelector('.translated').style.transform = 'translateY(120px)';
    return Adapter.collectVirtualListProbeSnapshot();
  });

  assert.equal(snapshot.scroll.scrollTop, 400);
  assert.equal(snapshot.wrapperCount, 2);
  assert.deepEqual(snapshot.items.map(item => item.role), ['user', 'assistant']);
  assert.deepEqual(snapshot.items.map(item => item.content.top), [50, 150]);
  assert.equal(snapshot.items[1].transformFingerprint === 'none', false);
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes('不能读取'), false);
  assert.equal('contentMarkdown' in snapshot.items[0], false);
});

test('shared turn wrapper records separate content-root geometry for user and assistant', () => {
  const raw = withDocument(`
    <main>
      <section data-message-id="turn-geometry">
        <div data-testid="send_message" class="whitespace-pre-wrap">用户问题</div>
        <div class="flow-markdown-body"><p>回答第一段</p></div>
        <div class="flow-markdown-body"><p>回答第二段</p></div>
      </section>
    </main>
  `, () => {
    const main = document.querySelector('main');
    const wrapper = document.querySelector('[data-message-id="turn-geometry"]');
    const userRoot = document.querySelector('[data-testid="send_message"]');
    const assistantRoots = document.querySelectorAll('.flow-markdown-body');
    setRect(main, { top: 100, bottom: 600 });
    setRect(wrapper, { top: 120, bottom: 360 });
    setRect(userRoot, { top: 140, bottom: 180 });
    setRect(assistantRoots[0], { top: 220, bottom: 260 });
    setRect(assistantRoots[1], { top: 280, bottom: 340 });
    return Adapter.collectVisibleOccurrences(0);
  });

  assert.deepEqual(raw.occurrences.map(item => item.role), ['user', 'assistant']);
  assert.deepEqual(raw.occurrences.map(item => item.visibilityEvidence), [
    {
      insideSelectedScrollContainer: true,
      wrapperIndex: 0,
      top: 120,
      bottom: 360,
      geometryProtocol: 2,
      geometryKind: 'content_roots',
      wrapperTopInContainer: 20,
      wrapperBottomInContainer: 260,
      contentTopInContainer: 40,
      contentBottomInContainer: 80,
      contentRootCount: 1
    },
    {
      insideSelectedScrollContainer: true,
      wrapperIndex: 0,
      top: 120,
      bottom: 360,
      geometryProtocol: 2,
      geometryKind: 'content_roots',
      wrapperTopInContainer: 20,
      wrapperBottomInContainer: 260,
      contentTopInContainer: 120,
      contentBottomInContainer: 240,
      contentRootCount: 2
    }
  ]);
});

test('assistant wrapper fallback is explicitly marked as weak geometry', () => {
  const raw = withDocument(`
    <main>
      <section data-message-id="assistant-fallback"><p>没有专用正文选择器的回答</p></section>
    </main>
  `, () => {
    const main = document.querySelector('main');
    const wrapper = document.querySelector('[data-message-id="assistant-fallback"]');
    setRect(main, { top: 50, bottom: 550 });
    setRect(wrapper, { top: 150, bottom: 250 });
    return Adapter.collectVisibleOccurrences(0);
  });

  assert.deepEqual(raw.occurrences[0].visibilityEvidence, {
    insideSelectedScrollContainer: true,
    wrapperIndex: 0,
    top: 150,
    bottom: 250,
    geometryProtocol: 2,
    geometryKind: 'wrapper_fallback',
    wrapperTopInContainer: 100,
    wrapperBottomInContainer: 200,
    contentTopInContainer: 100,
    contentBottomInContainer: 200,
    contentRootCount: 1
  });
});

test('shared turn wrapper keeps the sibling assistant Markdown reply', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="turn-1">
        <div data-testid="send_message" class="whitespace-pre-wrap">用户问题</div>
        <div class="flow-markdown-body"><p>豆包回答</p></div>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.role), ['user', 'assistant']);
  assert.deepEqual(
    batch.messages.map(message => message.contentMarkdown),
    ['用户问题', '豆包回答']
  );
});

test('Markdown body nested inside a proven user bubble is not duplicated as assistant', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-1" data-testid="send_message">
        <div class="flow-markdown-body"><p>带 Markdown 的用户问题</p></div>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.role), ['user']);
});

test('generic message body in a separate reply wrapper is collected as assistant', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-2" data-testid="send_message">
        <div data-testid="message_text_content">另一个用户问题</div>
      </section>
      <section data-message-id="assistant-2">
        <div data-testid="message_text_content"><p>使用通用正文节点的豆包回答</p></div>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.role), ['user', 'assistant']);
  assert.deepEqual(
    batch.messages.map(message => message.contentMarkdown),
    ['另一个用户问题', '使用通用正文节点的豆包回答']
  );
  assert.deepEqual(batch.assistantProbe, {
    candidateBodyCount: 2,
    userExcludedCount: 1,
    utilityExcludedCount: 0,
    acceptedBodyCount: 1,
    acceptedGroupCount: 1,
    emptyGroupCount: 0,
    fallbackWrapperCount: 0,
    emptyFallbackCount: 0,
    utilityWrapperCount: 0,
    unknownWrapperCount: 1,
    structureHints: {
      testIds: ['message_text_content'],
      classTokens: []
    },
    selectorCounts: {
      flowMarkdown: 0,
      messageText: 2,
      assistantContent: 0,
      receiveMessage: 0
    }
  });
});

test('unknown non-user wrappers expose bounded structural hints without message text', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-3" data-testid="send_message">用户问题</section>
      <section data-message-id="assistant-3" class="chat-answer-shell">
        <div data-testid="ai_reply_content" class="answer-content-rich">不能进入诊断结果的回答正文</div>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.equal(batch.assistantProbe.unknownWrapperCount, 1);
  assert.deepEqual(batch.assistantProbe.structureHints.testIds, ['ai_reply_content']);
  assert.deepEqual(
    batch.assistantProbe.structureHints.classTokens,
    ['chat-answer-shell', 'answer-content-rich']
  );
  assert.equal(JSON.stringify(batch.assistantProbe).includes('不能进入诊断结果'), false);
  assert.equal(
    Adapter.formatAssistantProbe(batch.assistantProbe),
    'AI候选 0 · 接收 0 · 用户排除 0 · 工具区排除 0 · ' +
      '边界回退 1 · 空回退 0 · 工具包装 0 · 未识别包装 1 · ' +
      '类型 flow=0/text=0/assistant=0/receive=0 · ' +
      '结构 testid=ai_reply_content；class=chat-answer-shell/answer-content-rich'
  );
});

test('strong user marker wins even when the user pasted rich formatting', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-rich" data-testid="send_message">
        <p>第一段</p><p><strong>用户自己加粗的文字</strong></p><pre><code>user code</code></pre>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.role), ['user']);
  assert.match(batch.messages[0].contentMarkdown, /用户自己加粗的文字/);
});

test('multiple strong user wrappers keep DOM order', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-a" data-testid="send_message">问题 A</section>
      <section data-message-id="user-b" data-testid="send_message">问题 B</section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.contentMarkdown), ['问题 A', '问题 B']);
});

test('markerless canonical wrapper with rich formatting is an assistant message', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-1" data-testid="send_message">用户问题</section>
      <section data-message-id="assistant-1">
        <p>第一段回答。</p>
        <p><strong>关键结论</strong></p>
        <ul><li>要点一</li><li>要点二</li></ul>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.role), ['user', 'assistant']);
  assert.match(batch.messages[1].structuralSignature, /assistant-wrapper-fallback/);
  assert.match(batch.messages[1].structuralSignature, /bold=1/);
});

test('markerless one-paragraph canonical wrapper is still an assistant message', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-2" data-testid="send_message">用户问题</section>
      <section data-message-id="assistant-2"><p>简短的豆包回答。</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.role), ['user', 'assistant']);
});

test('utility canonical wrappers do not become assistant messages', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-1" data-testid="send_message">用户问题</section>
      <section data-message-id="thinking-1" class="thinking-panel"><p>内部思考</p></section>
      <section data-message-id="source-1" class="source-list"><p>来源卡片</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.role), ['user']);
  assert.equal(batch.assistantProbe.utilityWrapperCount, 2);
});

test('known assistant body and wrapper fallback emit one reply, not two', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-1" data-testid="send_message">用户问题</section>
      <section data-message-id="assistant-1">
        <div class="flow-markdown-body"><p>唯一回复</p></div>
        <button>复制</button>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(message => message.contentMarkdown), ['用户问题', '唯一回复']);
  assert.equal(batch.messages.filter(message => message.role === 'assistant').length, 1);
});

test('message-like wrappers outside the selected scroll container are ignored', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="user-1" data-testid="send_message">用户问题</section>
      <section data-message-id="assistant-1"><p>豆包回答</p></section>
    </main>
    <aside data-message-id="navigation-card"><p>页面导航文字</p></aside>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(
    batch.messages.map(message => message.contentMarkdown),
    ['用户问题', '豆包回答']
  );
});

test('two overlapping dual-role batches merge into one ordered transcript', () => {
  const older = withDocument(`
    <main>
      <section data-message-id="u1" data-testid="send_message">Q1</section>
      <section data-message-id="a1"><p><strong>A1</strong></p></section>
      <section data-message-id="u2" data-testid="send_message">Q2</section>
      <section data-message-id="a2"><p>A2</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(0).messages);
  const newer = withDocument(`
    <main>
      <section data-message-id="u2-rerendered" data-testid="send_message">Q2</section>
      <section data-message-id="a2-rerendered"><p>A2</p></section>
      <section data-message-id="u3" data-testid="send_message">Q3</section>
      <section data-message-id="a3"><p>A3</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(1).messages);

  const merged = Core.mergeOlderBatch(newer, older);
  assert.equal(merged.gap, false);
  assert.deepEqual(
    merged.messages.map(message => (
      `${message.role}:${message.contentMarkdown.replace(/\*\*/g, '')}`
    )),
    ['user:Q1', 'assistant:A1', 'user:Q2', 'assistant:A2', 'user:Q3', 'assistant:A3']
  );
});

test('multiple markerless wrappers in one turn count as one assistant reply', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="u1" data-testid="send_message">问题</section>
      <section data-message-id="a1"><p>第一段</p></section>
      <section data-message-id="a2"><p>第二段</p></section>
      <section data-message-id="a3"><p>第三段</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.messages.map(item => item.role), ['user', 'assistant']);
  assert.equal(batch.messages[1].contentMarkdown, '第一段\n\n第二段\n\n第三段');
});

test('weak send-message class collisions stay out of the user channel', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="u1" data-testid="send_message">用户问题</section>
      <section data-message-id="assistant-weak-collision">
        <p>豆包回答正文</p>
        <div class="send-message-feedback">这条回答有帮助吗</div>
        <div class="send-message-action-bar"><button>复制</button></div>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.diagnostics, []);
  assert.deepEqual(batch.messages.map(item => item.role), ['user', 'assistant']);
  assert.equal(batch.messages[1].contentMarkdown, '豆包回答正文');
});

test('weak user wrapper keeps substantive content and discards empty controls', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="weak-u1" class="send-message-shell">
        <div class="send-message-content">弱标记用户问题</div>
        <div class="send-message-feedback"><button>反馈</button></div>
      </section>
      <section data-message-id="a1"><p>豆包回答</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.diagnostics, []);
  assert.deepEqual(batch.messages.map(item => item.role), ['user', 'assistant']);
  assert.deepEqual(
    batch.messages.map(item => item.contentMarkdown),
    ['弱标记用户问题', '豆包回答']
  );
});

test('identical substantive user candidates collapse to one accepted root', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="weak-u2" class="send-message-shell">
        <div class="send-message-content">重复渲染的用户问题</div>
        <div class="send_message-content">重复渲染的用户问题</div>
        <div class="send-message-action-bar"><button>复制</button></div>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.diagnostics, []);
  assert.deepEqual(batch.messages.map(item => item.role), ['user']);
  assert.equal(batch.messages[0].contentMarkdown, '重复渲染的用户问题');
});

test('distinct substantive user candidates still block ambiguous extraction', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="weak-u3" class="send-message-shell">
        <div class="send-message-content">候选正文 A</div>
        <div class="send_message-content">候选正文 B</div>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.equal(batch.messages.length, 0);
  assert.deepEqual(batch.diagnostics.map(item => item.code), ['ambiguous_content_root']);
});

test('assistant body inside accepted weak user root is excluded but its sibling is retained', () => {
  const batch = withDocument(`
    <main>
      <section data-message-id="shared-weak" class="send-message-shell">
        <div class="send-message-content">
          <div class="flow-markdown-body"><p>用户粘贴的 Markdown</p></div>
        </div>
        <div class="flow-markdown-body"><p>同包装内的豆包回答</p></div>
      </section>
    </main>
  `, () => Adapter.collectVisibleBatch(0));

  assert.deepEqual(batch.diagnostics, []);
  assert.deepEqual(batch.messages.map(item => item.role), ['user', 'assistant']);
  assert.deepEqual(
    batch.messages.map(item => item.contentMarkdown),
    ['用户粘贴的 Markdown', '同包装内的豆包回答']
  );
});

test('one long reply stays one assistant across three virtual batches', () => {
  const older = withDocument(`
    <main>
      <section data-message-id="old-u1" data-testid="send_message">问题一</section>
      <section data-message-id="old-a1"><p>段落一</p></section>
      <section data-message-id="old-a2"><p>共享段落二</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(0).messages);
  const middle = withDocument(`
    <main>
      <section data-message-id="mid-a2-new"><p>共享段落二</p></section>
      <section data-message-id="mid-a3"><p>共享段落三</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(1).messages);
  const newer = withDocument(`
    <main>
      <section data-message-id="new-a3-new"><p>共享段落三</p></section>
      <section data-message-id="new-a4"><p>段落四</p></section>
      <section data-message-id="new-u2" data-testid="send_message">问题二</section>
      <section data-message-id="new-b1"><p>第二条回答</p></section>
    </main>
  `, () => Adapter.collectVisibleBatch(2).messages);

  const middleMerge = Core.mergeOlderBatch(newer, middle);
  assert.equal(middleMerge.gap, false);
  const finalMerge = Core.mergeOlderBatch(middleMerge.messages, older);
  assert.equal(finalMerge.gap, false);
  assert.deepEqual(finalMerge.messages.map(item => item.role), [
    'user', 'assistant', 'user', 'assistant'
  ]);
  assert.equal(
    finalMerge.messages[1].contentMarkdown,
    '段落一\n\n共享段落二\n\n共享段落三\n\n段落四'
  );
  assert.equal(finalMerge.messages[3].contentMarkdown, '第二条回答');
});

test('v2 raw capture preserves consecutive assistant wrappers as separate evidence', () => {
  const raw = withDocument(`
    <main>
      <section data-message-id="u1" data-testid="send_message">问题</section>
      <section data-message-id="a1"><p>part one</p></section>
      <section data-message-id="a2"><p>part two</p></section>
      <section data-message-id="a3"><p>part three</p></section>
      <section data-message-id="u2" data-testid="send_message">追问</section>
    </main>
  `, () => ({
    raw: Adapter.collectVisibleOccurrences(4),
    legacy: Adapter.collectVisibleBatch(4)
  }));

  assert.deepEqual(raw.raw.occurrences.map(item => item.role), [
    'user', 'assistant', 'assistant', 'assistant', 'user'
  ]);
  assert.deepEqual(raw.raw.occurrences.slice(1, 4).map(item => item.contentMarkdown), [
    'part one', 'part two', 'part three'
  ]);
  assert.equal(raw.legacy.messages.filter(item => item.role === 'assistant').length, 1);
  assert.equal(raw.raw.occurrences.every(item => item.roleEvidence), true);
  assert.equal(raw.raw.occurrences.every(item => item.visibilityEvidence), true);
});

test('v2 recognizes current Doubao union message wrappers without source IDs', () => {
  const raw = withDocument(`
    <main>
      <section data-testid="union_message">
        <div data-testid="send_message">
          <div data-testid="message_text_content">用户问题</div>
        </div>
      </section>
      <section data-testid="union_message">
        <div data-testid="receive_message">
          <div data-testid="message_text_content"><p>豆包回答</p></div>
        </div>
      </section>
    </main>
  `, () => Adapter.collectVisibleOccurrences(0));

  assert.deepEqual(raw.occurrences.map(item => item.role), ['user', 'assistant']);
  assert.deepEqual(raw.occurrences.map(item => item.contentMarkdown), ['用户问题', '豆包回答']);
  assert.deepEqual(raw.occurrences.map(item => item.sourceId), [null, null]);
});

test('v2 keeps repeated text in separate wrappers as separate occurrences', () => {
  const raw = withDocument(`
    <main>
      <section data-message-id="u1" data-testid="send_message">继续</section>
      <section data-message-id="a1"><p>好</p></section>
      <section data-message-id="u2" data-testid="send_message">继续</section>
    </main>
  `, () => Adapter.collectVisibleOccurrences(0));

  assert.deepEqual(raw.occurrences.map(item => item.contentMarkdown), ['继续', '好', '继续']);
  assert.notEqual(raw.occurrences[0].sourceId, raw.occurrences[2].sourceId);
});

test('visible link labels are retained without leaking link targets', () => {
  const raw = withDocument(`
    <main>
      <section data-message-id="a1" data-testid="receive_message">
        <div data-testid="message_text_content">
          <p>请查看 <a href="https://secret.example/private">可见标签</a></p>
        </div>
      </section>
    </main>
  `, () => Adapter.collectVisibleOccurrences(0));

  assert.match(raw.occurrences[0].contentMarkdown, /可见标签/);
  assert.doesNotMatch(raw.occurrences[0].contentMarkdown, /secret\.example|https?:/);
});

test('Doubao plugin block types retain normal text and exclude thinking and images', () => {
  const raw = withDocument(`
    <main>
      <section data-testid="union_message" data-render-engine="node">
        <div data-testid="receive_message">
          <div data-testid="message_text_content">
            <div data-plugin-identifier="10040">隐藏思考不应导出</div>
            <div data-plugin-identifier="10000"><p>正常可见回答</p></div>
            <div data-plugin-identifier="10052">图片内部描述不应导出</div>
          </div>
        </div>
      </section>
    </main>
  `, () => Adapter.collectVisibleOccurrences(0));

  assert.equal(raw.occurrences[0].contentMarkdown, '正常可见回答');
  assert.deepEqual(raw.occurrences[0].roleEvidence.renderEngines, ['node']);
  assert.deepEqual(raw.occurrences[0].roleEvidence.pluginIdentifiers, [
    '10040', '10000', '10052'
  ]);
});
