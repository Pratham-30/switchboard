_sb_zdotdir=$ZDOTDIR
ZDOTDIR=$SWITCHBOARD_USER_ZDOTDIR
[[ -r "$ZDOTDIR/.zprofile" ]] && builtin source "$ZDOTDIR/.zprofile"
SWITCHBOARD_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$_sb_zdotdir
builtin unset _sb_zdotdir
