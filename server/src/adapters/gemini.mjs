// Google Gemini CLI. NOT TESTED: written from the official documentation in December 2026
// (geminicli.com/docs/cli/headless, .../cli-reference, .../reference/configuration) and
// packages/core/src/{output/types,utils/errors,core/contentGenerator}.ts in its repository.
// Since 18 June 2026 Google only serves it to organisations with a Gemini Code Assist licence
// or to API keys; personal AI Pro and Ultra accounts were moved to Antigravity CLI.

const BUILT_IN = ['run_shell_command', 'glob', 'grep_search', 'search_file_content', 'list_directory', 'read_file',
  'read_many_files', 'replace', 'write_file', 'ask_user', 'write_todos', 'activate_skill', 'get_internal_docs',
  'enter_plan_mode', 'exit_plan_mode', 'google_web_search', 'web_fetch', 'list_mcp_resources', 'read_mcp_resource'];

/** @type {import('../adapters.mjs').Adapter} */
export default {
  id: 'gemini',
  name: 'Gemini CLI (not tested)',
  bin: 'gemini',
  loginHint: 'gemini',
  models: ['gemini-3-flash-preview'],
  tested: false,

  command({ model, resume, system, mcp, file }) {
    // System settings win over the user's and are only pointed at for this process.
    const settings = file('gemini-settings.json', JSON.stringify({
      tools: { core: [], exclude: BUILT_IN },
      mcp: { allowed: ['bloodfg'] },
      mcpServers: { bloodfg: { ...mcp, trust: true } },
      hooksConfig: { enabled: false },
      context: { fileName: 'BLOODFG_NO_CONTEXT.md' }, // so that no GEMINI.md is read
      security: { auth: { enforcedType: 'oauth-personal' } },
    }));
    return {
      args: ['--output-format', 'stream-json', '--approval-mode', 'default', '--extensions', 'none',
        '--allowed-mcp-server-names', 'bloodfg', '--skip-trust',
        ...(model ? ['--model', model] : []), ...(resume ? ['--resume', resume] : [])],
      env: { GEMINI_CLI_SYSTEM_SETTINGS_PATH: settings, GEMINI_SYSTEM_MD: file('system.md', system) },
    };
  },

  parse(m) {
    if (m.type === 'init') return [{ session: m.session_id }];
    if (m.type === 'message' && m.role === 'assistant' && m.content) return [{ text: m.content }];
    if (m.type === 'tool_use') return [{ tool: m.tool_name, input: m.parameters }];
    if (m.type === 'result') return [m.status === 'success' ? { done: true } : { error: m.error?.message ?? 'The run failed.' }];
    return [];
  },

  isLoginError: (message, code) => code === 41 || /auth method|authenticat/i.test(message),
};
