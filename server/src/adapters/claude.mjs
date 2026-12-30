// Claude Code. Flags checked against `claude --help` of v2.1.357.
/** @type {import('../adapters.mjs').Adapter} */
export default {
  id: 'claude',
  name: 'Claude Code',
  bin: 'claude',
  loginHint: 'claude auth login',
  models: ['sonnet', 'opus', 'haiku'],
  tested: true,

  async checkLogin(exec) {
    const { out } = await exec(['auth', 'status', '--json']);
    try {
      return JSON.parse(out).loggedIn === false ? 'Claude Code is signed out.' : '';
    } catch { return ''; } // unknown output: let the run itself tell
  },

  command({ model, resume, system, mcp, file, keep }) {
    const config = file('mcp.json', JSON.stringify({ mcpServers: { bloodfg: { type: 'stdio', ...mcp } } }));
    return {
      args: [
        '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
        '--strict-mcp-config', '--mcp-config', config,
        '--tools', '', '--allowedTools', 'mcp__bloodfg__*', '--permission-mode', 'dontAsk',
        // No user, project or local settings: that leaves out hooks, plugins and CLAUDE.md.
        // --bare would also do it, but it does not use the subscription login.
        '--setting-sources', '', '--disable-slash-commands', '--no-chrome',
        '--system-prompt', system,
        ...(model ? ['--model', model] : []),
        ...(resume ? ['--resume', resume] : []),
        ...(keep ? ['--input-format', 'stream-json'] : []),
      ],
      // The input of a tool call arrives as it is written, not when it is complete.
      env: { CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', ENABLE_TOOL_SEARCH: 'false' },
    };
  },

  say: prompt => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] } }),

  parse(m) {
    if (m.type === 'system' && m.subtype === 'init') return [{ session: m.session_id }];
    if (m.type === 'stream_event') {
      const { type, content_block: b, delta: d } = m.event ?? {};
      if (type === 'message_start') return [{ phase: 'thinking' }];
      if (type === 'content_block_start' && b?.type === 'tool_use') return [{ writing: b.name }];
      if (type === 'content_block_start' && b?.type === 'text') return [{ phase: 'writing' }];
      if (type === 'content_block_delta' && d?.type === 'input_json_delta' && d.partial_json) return [{ json: d.partial_json }];
      if (type === 'content_block_stop') return [{ written: true }];
      return [];
    }
    if (m.type === 'assistant') {
      if (m.error) return []; // the result line repeats it
      return (m.message?.content ?? []).flatMap((/** @type {any} */ b) =>
        b.type === 'text' && b.text.trim() ? [{ text: b.text }] : b.type === 'tool_use' ? [{ tool: b.name, input: b.input }] : []);
    }
    if (m.type === 'result') {
      return [{ session: m.session_id }, m.is_error || m.subtype !== 'success'
        ? { error: String(m.result || m.errors?.join('; ') || m.subtype) } : { done: true }];
    }
    return [];
  },

  isLoginError: message => /not logged in|\/login|authentication_error|oauth token|invalid api key/i.test(message),
};
