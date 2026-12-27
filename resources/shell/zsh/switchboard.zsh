# Switchboard marks: OSC 133 (prompt, command, exit), OSC 6973 (cwd, command line). Adapted from VS Code and Ghostty (MIT).
[[ -n "$_sb_loaded" ]] && builtin return
typeset -g _sb_loaded=1 _sb_state=idle
builtin autoload -Uz add-zsh-hook

# Escapes \ ; and control characters so the text can ride inside an OSC; result in REPLY.
_sb_esc() {
  REPLY=${1//\\/\\\\}
  REPLY=${REPLY//;/\\x3b}
  REPLY=${REPLY//$'\a'/\\x07}
  REPLY=${REPLY//$'\e'/\\x1b}
  REPLY=${REPLY//$'\n'/\\x0a}
  REPLY=${REPLY//$'\r'/\\x0d}
}

_sb_precmd_first() {
  local ret=$?
  [[ $_sb_state == running ]] && builtin printf '\e]133;D;%s\a' "$ret"
  _sb_state=prompt
}

_sb_precmd_last() {
  _sb_esc "$PWD"
  builtin printf '\e]6973;cwd;%s\a' "$REPLY"
  # Wrap whatever PS1 the user's own hooks produced this time.
  [[ $PS1 != *$'\e]133;B'* ]] && PS1=$'%{\e]133;A\a%}'"$PS1"$'%{\e]133;B\a%}'
}

_sb_preexec() {
  _sb_esc "$1"
  builtin printf '\e]6973;cmd;%s\a\e]133;C\a' "$REPLY"
  _sb_state=running
}

precmd_functions=(_sb_precmd_first $precmd_functions)
add-zsh-hook precmd _sb_precmd_last
add-zsh-hook preexec _sb_preexec
