#!chezscheme
;; Run the upstream swish-test unchanged. The source build puts MAT in
;; release/lib, whereas a normal installation puts it next to swish in lib/.
(import (chezscheme) (swish imports))
(let* ([bin (path-parent (osi_get_executable_path))]
       [installed (path-combine bin "swish-test")]
       [local ".runtime/adamkew-swish/src/swish/swish-test"]
       [runner (if (file-exists? installed) installed local)]
       [args (cons* "-L" (cd) (command-line-arguments))])
  (unless (file-exists? runner)
    (error 'swish-test "Run make bootstrap or use an installation with swish-test"))
  (unless (file-exists? installed)
    (library-directories (cons ".runtime/adamkew-swish/build/release/lib" (library-directories))))
  ;; The first library directory is also the base for metamodels/*.scm.
  (parameterize ([command-line (cons runner args)]
                 [command-line-arguments args])
    (load runner)))
