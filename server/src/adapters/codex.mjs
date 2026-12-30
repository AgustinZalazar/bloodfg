// OpenAI Codex CLI. NOT TESTED: written from the official documentation in December 2026
// (learn.chatgpt.com/docs/non-interactive-mode, .../config-file/config-reference) and
// codex-rs/exec/src/{cli,exec_events}.rs in github.com/openai/codex.

/** JSON strings and arrays of strings are also valid TOML. @param {string} key @param {any} value */
const set = (key, value) => ['-c', `${key}=${JSON.stringify(value)}`];

/** @type {import('../adapters.mjs').Adapter} */
export default {
  id: 'codex',
  name: 'Codex (not tested)',
  bin: 'codex',
  loginHint: 'codex login',
  models: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'],
  tested: false,

  async checkLogin(exec) {
    const { code, out } = await exec(['login', 'status']);
    if (/API key/i.test(out)) return 'Codex is signed in with an API key, not with a ChatGPT subscription.';
    return code === 0 ? '' : 'Codex is signed out.';
  },

  command({ model, resume, system, mcp }) {
    return {
      args: [
        'exec', '--json', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only',
        ...(model ? ['--model', model] : []),
        ...set('approval_policy', 'never'), ...set('web_search', 'disabled'), ...set('project_doc_max_bytes', 0),
        ...['shell_tool', 'apps', 'hooks', 'multi_agent', 'view_image', 'remote_plugin'].flatMap(f => set(`features.${f}`, false)),
        ...set('skills.include_instructions', false),
        ...set('developer_instructions', system),
        ...set('mcp_servers.bloodfg.command', mcp.command), ...set('mcp_servers.bloodfg.args', mcp.args),
        // By name only: the values stay out of the command line.
        ...set('mcp_servers.bloodfg.env_vars', Object.keys(mcp.env)),
        ...set('mcp_servers.bloodfg.required', true), ...set('mcp_servers.bloodfg.default_tools_approval_mode', 'approve'),
        ...(resume ? ['resume', resume] : []), '-',
      ],
      env: mcp.env,
    };
  },

  parse(m) {
    if (m.type === 'thread.started') return [{ session: m.thread_id }];
    if (m.type === 'item.started' && m.item?.type === 'mcp_tool_call') return [{ tool: m.item.tool, input: m.item.arguments }];
    if (m.type === 'item.completed' && m.item?.type === 'agent_message') return [{ text: m.item.text }];
    if (m.type === 'turn.completed') return [{ done: true }];
    if (m.type === 'turn.failed') return [{ error: m.error?.message ?? 'The turn failed.' }];
    return []; // a top-level "error" can be a retry notice; turn.failed or the exit code decide
  },

  isLoginError: message => /not logged in|codex login|401 unauthorized/i.test(message),
};
