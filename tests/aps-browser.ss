;; Test-only stdin transport to an isolated Studio handler. No listener,
;; gateway credential, data-dir override or manufacturing writer.
(import (chezscheme) (swish imports) (mes protocol) (mes studio) (mes model))
(define dir (path-combine (osi_get_temp_directory) (uuid->string (osi_make_uuid))))
(mkdir dir)
(define handle
  (make-studio-handler (read-model "examples/plant.scm") (call-with-input-file "examples/shift.scm" get-string-all)
                       dir (lambda (_) (json-error "No production writer in the browser fixture"))))
(dynamic-wind void
  (lambda ()
    (let loop ()
      (let ([line (get-line (current-input-port))])
        (unless (eof-object? line)
          (let ([q (parse-json line)])
            (display (render-json (handle (string->symbol (json:ref q 'method "GET"))
                                    (json:ref q 'path "") (json:ref q 'body ""))))
            (newline) (flush-output-port))
          (loop)))))
  (lambda () (handle)))
