*----------------------------------------------------------------------*
* YCL_MONX_HTTP: larger monX Coder source writes and a longer brain wait
*
* - Source writes (/v1/dev/source/*) may carry programs up to 5 MB; every
*   other request stays at 1 MB, file uploads at 11 MB.
* - The brain may take up to 600 s to answer (writing a program can take the
*   model minutes); before, SM59's default timeout (about 2 min) applied and
*   the user saw "SAP, monX beyne ulaşamadı".
* Apply together with docs/ycl_monx_http_if_match.abap (If-Match / ETag).
*
* SE24 > YCL_MONX_HTTP > Change. Four places, marked 1-4.
* Then Check (Ctrl+F2) and Activate (Ctrl+F3).
*----------------------------------------------------------------------*


*----------------------------------------------------------------------*
* 1) PRIVATE SECTION: after the constant gc_max_file_body
*----------------------------------------------------------------------*
    CONSTANTS gc_max_source_body TYPE i VALUE 6291456.   " 6 MB: monX Coder source writes (programs up to 5 MB)
    CONSTANTS gc_timeout       TYPE i VALUE 600.         " seconds the brain may take (writing a program can take minutes)


*----------------------------------------------------------------------*
* 2) METHOD if_http_extension~handle_request, the body size check:
*    replace
*        IF lv_path CP '/v1/files*'.
*          lv_max = gc_max_file_body.
*        ELSE.
*    with
*----------------------------------------------------------------------*
    IF lv_path CP '/v1/files*'.
      lv_max = gc_max_file_body.
    ELSEIF lv_path CP '/v1/dev/source/*'.
      lv_max = gc_max_source_body.
    ELSE.


*----------------------------------------------------------------------*
* 3) and 4) METHOD forward: both lines
*        lo_client->send( EXCEPTIONS OTHERS = 1 ).
*    (the first request and the one in the relay loop) become
*----------------------------------------------------------------------*
    lo_client->send( EXPORTING timeout = gc_timeout EXCEPTIONS OTHERS = 1 ).
