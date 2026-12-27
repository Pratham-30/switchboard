_sb_zdotdir=$ZDOTDIR
ZDOTDIR=$SWITCHBOARD_USER_ZDOTDIR
# macOS /etc/zshrc derived HISTFILE from our ZDOTDIR; history belongs in the user's.
[[ "$HISTFILE" == "$_sb_zdotdir/.zsh_history" ]] && HISTFILE=$ZDOTDIR/.zsh_history
[[ -r "$ZDOTDIR/.zshrc" ]] && builtin source "$ZDOTDIR/.zshrc"
# Tests point shells at their own history so they never write into the user's.
[[ -n "$SWITCHBOARD_HISTFILE" ]] && HISTFILE=$SWITCHBOARD_HISTFILE
SWITCHBOARD_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$_sb_zdotdir
builtin unset _sb_zdotdir
[[ -o interactive ]] && builtin source "$ZDOTDIR/switchboard.zsh"
