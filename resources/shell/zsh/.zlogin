_sb_zdotdir=$ZDOTDIR
ZDOTDIR=$SWITCHBOARD_USER_ZDOTDIR
[[ -r "$ZDOTDIR/.zlogin" ]] && builtin source "$ZDOTDIR/.zlogin"
# Hand ZDOTDIR back for good so nested shells read only the user's files.
if [[ "$SWITCHBOARD_USER_ZDOTDIR" == "$HOME" ]]; then builtin unset ZDOTDIR; else ZDOTDIR=$SWITCHBOARD_USER_ZDOTDIR; fi
builtin unset SWITCHBOARD_USER_ZDOTDIR _sb_zdotdir
