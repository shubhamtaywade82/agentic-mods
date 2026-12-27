// Type-check only. The engine's declarations leave the built-in tool table empty, so every tool
// argument reads as `unknown`; the engine lays the real table beside a mod it loads, which this
// checkout does not have. These are the arguments the mods read, and nothing more. They are a
// stand-in written here, not the engine's schema: add a field only when a mod reads it.
declare module 'claude-code' {
  interface BuiltinToolInputs {
    Bash: { command: string }
    Edit: { file_path: string; old_string: string; new_string: string }
    NotebookEdit: { notebook_path: string }
    Read: { file_path: string }
    Write: { file_path: string; content: string }
  }
}
