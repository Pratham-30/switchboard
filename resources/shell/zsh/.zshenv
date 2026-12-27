# Switchboard shell integration. ZDOTDIR points here; each wrapper runs the user's own file, then hands ZDOTDIR back.
_sb_zdotdir=$ZDOTDIR
ZDOTDIR=${SWITCHBOARD_USER_ZDOTDIR:-$HOME}
[[ -r "$ZDOTDIR/.zshenv" ]] && builtin source "$ZDOTDIR/.zshenv"
SWITCHBOARD_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$_sb_zdotdir
builtin unset _sb_zdotdir
