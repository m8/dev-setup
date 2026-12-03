" Runs after vimtex's syntax: mark the rest of a TODO comment line, so it stands out from
" normal comments. The keyword itself is vimtex's texCommentTodo. Colors are set in init.lua.
syntax case ignore
syntax match texTodoNote /\v%(<%(todo|fixme|xxx)>)@<=.*$/ contained containedin=texComment
syntax case match
