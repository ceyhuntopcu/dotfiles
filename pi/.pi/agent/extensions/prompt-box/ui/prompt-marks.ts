/**
 * Pi's OSC 133 prompt marks, which it puts at the start of the first and the last line of each user and assistant
 * message. Pi removes them in regular mode, and fullscreen mode jumps to prompts by them, but both only at the
 * start of a line. Anywhere else they reach the terminal, which reads them as a new shell prompt.
 */

// One OSC 133 prompt mark
export const PROMPT_MARK = /\x1b\]133;[ABC](?:\x07|\x1b\\)/g;
// The prompt marks at the start of a line, as Pi matches them
export const LEADING_PROMPT_MARKS = new RegExp(`^(?:${PROMPT_MARK.source})+`);
