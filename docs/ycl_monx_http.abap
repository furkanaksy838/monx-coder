CLASS ycl_monx_http DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    INTERFACES if_http_extension.

  PRIVATE SECTION.
    CONSTANTS gc_max_body      TYPE i VALUE 1048576.     " 1 MB
    CONSTANTS gc_max_file_body TYPE i VALUE 11534336.    " 11 MB: 10 MB file + multipart overhead
    CONSTANTS gc_max_source_body TYPE i VALUE 6291456.   " 6 MB: monX Coder source writes (programs up to 5 MB)
    CONSTANTS gc_timeout       TYPE i VALUE 600.         " seconds the brain may take (writing a program can take minutes)

    " SM59 type G destination to the monX API (Container Apps, mTLS client certificate from STRUST)
    CONSTANTS gc_destination TYPE rfcdest VALUE 'YMONX_AI'.
    " Characters allowed in forwarded paths
    CONSTANTS gc_path_chars TYPE string
      VALUE `abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/_-:`.

    METHODS is_valid_path
      IMPORTING iv_path      TYPE string
      RETURNING VALUE(rv_ok) TYPE abap_bool.

    METHODS new_correlation_id
      RETURNING VALUE(rv_corr) TYPE string.

    METHODS reply
      IMPORTING io_server TYPE REF TO if_http_server
                iv_status TYPE i
                iv_error  TYPE string
                iv_corr   TYPE string.
        "! GET /v1/coder: monX Coder's address for this system (STVARV parameter YMONX_CODER_URL).
       "! STVARV parameter YMONX_CODER_URL when it is an https address, otherwise empty.
    METHODS coder_address
      RETURNING VALUE(rv_url) TYPE string.
    "! GET /v1/coder: this SAP system's launch address for monX Coder.
    METHODS coder_url
      IMPORTING io_server TYPE REF TO if_http_server
                iv_corr   TYPE string.
    "! GET /v1/coder/launch: reentrance ticket for the logged-on user, then 302 to monX Coder.
    METHODS coder_launch
      IMPORTING io_server TYPE REF TO if_http_server
                iv_corr   TYPE string.
    "! GET /v1/coder/whoami: the logged-on user and client.
    METHODS coder_whoami
      IMPORTING io_server TYPE REF TO if_http_server
                iv_corr   TYPE string.
    "! Short HTML page for the browser (errors of /v1/coder/launch).
    METHODS html_page
      IMPORTING io_server TYPE REF TO if_http_server
                iv_status TYPE i
                iv_text   TYPE string
                iv_corr   TYPE string.


    METHODS forward
      IMPORTING io_server   TYPE REF TO if_http_server
                iv_path     TYPE string
                iv_identity TYPE string
                iv_corr     TYPE string
                iv_approved TYPE string OPTIONAL.
    METHODS source_local
      IMPORTING io_server TYPE REF TO if_http_server
                iv_path   TYPE string
                iv_corr   TYPE string.
    "! POST /v1/dev/log: monX Coder's writes through ADT, one row each in YMONX_T_DEVLOG (as YCL_MONX_DEV logs).
    "! action "precheck" writes nothing: it only proves YMONX DEV (Gate 3) before monX Coder writes.
    METHODS dev_log
      IMPORTING io_server TYPE REF TO if_http_server
                iv_corr   TYPE string.


ENDCLASS.



CLASS YCL_MONX_HTTP IMPLEMENTATION.


    METHOD forward.
    DATA lo_client TYPE REF TO if_http_client.
    DATA lv_query  TYPE string.
    DATA lv_uri    TYPE string.
    DATA lv_method TYPE string.
    DATA lv_ctype  TYPE string.
    DATA lv_body   TYPE xstring.
    DATA lv_status TYPE i.
    DATA lo_relay  TYPE REF TO ycl_monx_relay.
    DATA lv_relay  TYPE string.
    DATA lv_calls  TYPE string.
    DATA lv_reply  TYPE string.
    DATA lv_round  TYPE i.
    DATA lv_pass   TYPE string.
    DATA lv_add    TYPE string.
    DATA lt_params TYPE STANDARD TABLE OF string.
    DATA lv_param  TYPE string.
    DATA lv_key    TYPE string.
    DATA lv_value  TYPE string.
    DATA lv_vlen   TYPE i.
    DATA lv_retry  TYPE string.
    DATA lv_disp   TYPE string.
    DATA lv_cache  TYPE string.
    DATA lv_match  TYPE string.
    DATA lv_etag   TYPE string.

    cl_http_client=>create_by_destination(
      EXPORTING
        destination = gc_destination
      IMPORTING
        client      = lo_client
      EXCEPTIONS
        OTHERS      = 1 ).
    IF sy-subrc <> 0.
      reply( io_server = io_server iv_status = 502 iv_error = `destination_error` iv_corr = iv_corr ).
      RETURN.
    ENDIF.

    " Path prefix of the SM59 destination (e.g. /monx) is prepended by the framework
    " Query parameters: limit, format and disposition are passed on, sap-client stays here, anything else is refused
    lv_query = io_server->request->get_header_field( '~query_string' ).
    CLEAR lv_pass.
    IF lv_query IS NOT INITIAL.
      SPLIT lv_query AT '&' INTO TABLE lt_params.
      LOOP AT lt_params INTO lv_param.
        IF lv_param IS INITIAL.
          CONTINUE.
        ENDIF.
        CLEAR: lv_key, lv_value, lv_add.
        SPLIT lv_param AT '=' INTO lv_key lv_value.
        TRANSLATE lv_key TO LOWER CASE.
        lv_vlen = strlen( lv_value ).
        IF lv_key = 'sap-client'.
          CONTINUE.
        ELSEIF lv_key = 'limit' AND lv_value CO '0123456789' AND lv_vlen >= 1 AND lv_vlen <= 4.
          CONCATENATE 'limit=' lv_value INTO lv_add.
        ELSEIF lv_key = 'format'.
          TRANSLATE lv_value TO LOWER CASE.
          IF lv_value = 'docx' OR lv_value = 'pdf' OR lv_value = 'xlsx' OR lv_value = 'pptx' OR lv_value = 'txt'.
            CONCATENATE 'format=' lv_value INTO lv_add.
          ELSE.
            lo_client->close( ).
            reply( io_server = io_server iv_status = 400 iv_error = `invalid_query` iv_corr = iv_corr ).
            RETURN.
          ENDIF.
        ELSEIF lv_key = 'disposition'.
          TRANSLATE lv_value TO LOWER CASE.
          IF lv_value = 'inline' OR lv_value = 'attachment'.
            CONCATENATE 'disposition=' lv_value INTO lv_add.
          ELSE.
            lo_client->close( ).
            reply( io_server = io_server iv_status = 400 iv_error = `invalid_query` iv_corr = iv_corr ).
            RETURN.
          ENDIF.
        ELSE.
          lo_client->close( ).
          reply( io_server = io_server iv_status = 400 iv_error = `invalid_query` iv_corr = iv_corr ).
          RETURN.
        ENDIF.
        IF lv_pass IS INITIAL.
          lv_pass = lv_add.
        ELSE.
          CONCATENATE lv_pass '&' lv_add INTO lv_pass.
        ENDIF.
      ENDLOOP.
    ENDIF.
    IF lv_pass IS INITIAL.
      lv_uri = iv_path.
    ELSE.
      CONCATENATE iv_path '?' lv_pass INTO lv_uri.
    ENDIF.
    cl_http_utility=>set_request_uri( request = lo_client->request
                                      uri     = lv_uri ).

    lv_method = io_server->request->get_header_field( '~request_method' ).
    lo_client->request->set_method( lv_method ).
    lo_client->request->set_header_field( name = 'X-Monx-Identity'       value = iv_identity ).
    lo_client->request->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).

    lv_ctype = io_server->request->get_header_field( 'content-type' ).
    IF lv_ctype IS NOT INITIAL.
      lo_client->request->set_header_field( name = 'Content-Type' value = lv_ctype ).
    ENDIF.
    " Admin changes: version the change is based on (optimistic locking); only a version tag passes
    lv_match = io_server->request->get_header_field( 'if-match' ).
    IF lv_match IS NOT INITIAL AND strlen( lv_match ) <= 40 AND lv_match CO 'W/"0123456789'.
      lo_client->request->set_header_field( name = 'If-Match' value = lv_match ).
    ENDIF.
    lv_body = io_server->request->get_data( ).
    IF lv_body IS NOT INITIAL.
      lo_client->request->set_data( lv_body ).
    ENDIF.

    lo_client->send( EXPORTING timeout = gc_timeout EXCEPTIONS OTHERS = 1 ).
    IF sy-subrc = 0.
      lo_client->receive( EXCEPTIONS OTHERS = 1 ).
    ENDIF.
    IF sy-subrc <> 0.
      lo_client->close( ).
      reply( io_server = io_server iv_status = 502 iv_error = `upstream_unreachable` iv_corr = iv_corr ).
      RETURN.
    ENDIF.

    " Relay loop: run the Minra reads the API asks for in this user's session
    lv_relay = lo_client->response->get_header_field( ycl_monx_relay=>gc_header ).
    WHILE lv_relay = ycl_monx_relay=>gc_sap_calls.
      lv_round = lv_round + 1.
      IF lv_round > ycl_monx_relay=>gc_max_rounds.
        lo_client->close( ).
        reply( io_server = io_server iv_status = 502 iv_error = `relay_limit` iv_corr = iv_corr ).
        RETURN.
      ENDIF.
      IF lo_relay IS INITIAL.
        CREATE OBJECT lo_relay.
        IF iv_approved IS NOT INITIAL.
          lo_relay->set_approval( iv_approved ).
        ENDIF.
      ENDIF.
      lv_calls = lo_client->response->get_cdata( ).
      lv_reply = lo_relay->run_calls( lv_calls ).

      lo_client->refresh_request( ).
      cl_http_utility=>set_request_uri( request = lo_client->request
                                        uri     = ycl_monx_relay=>gc_path ).
      lo_client->request->set_method( 'POST' ).
      lo_client->request->set_header_field( name = 'X-Monx-Identity'       value = iv_identity ).
      lo_client->request->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
      lo_client->request->set_header_field( name = 'Content-Type'          value = 'text/plain; charset=utf-8' ).
      lo_client->request->set_cdata( lv_reply ).

      lo_client->send( EXPORTING timeout = gc_timeout EXCEPTIONS OTHERS = 1 ).
      IF sy-subrc = 0.
        lo_client->receive( EXCEPTIONS OTHERS = 1 ).
      ENDIF.
      IF sy-subrc <> 0.
        lo_client->close( ).
        reply( io_server = io_server iv_status = 502 iv_error = `upstream_unreachable` iv_corr = iv_corr ).
        RETURN.
      ENDIF.
      lv_relay = lo_client->response->get_header_field( ycl_monx_relay=>gc_header ).
    ENDWHILE.

    lo_client->response->get_status( IMPORTING code = lv_status ).
    lv_ctype = lo_client->response->get_header_field( 'content-type' ).
    lv_body  = lo_client->response->get_data( ).
    lv_retry = lo_client->response->get_header_field( 'retry-after' ).
    lv_disp  = lo_client->response->get_header_field( 'content-disposition' ).
    lv_cache = lo_client->response->get_header_field( 'cache-control' ).
    lv_etag  = lo_client->response->get_header_field( 'etag' ).
    lo_client->close( ).

    io_server->response->set_status( code = lv_status reason = '' ).
    io_server->response->set_header_field( name = 'Content-Type'          value = lv_ctype ).
    IF lv_retry IS NOT INITIAL AND lv_retry CO '0123456789'.
      io_server->response->set_header_field( name = 'Retry-After' value = lv_retry ).
    ENDIF.
    " Downloads: file name and no caching; values with line breaks are never passed on
    IF lv_disp IS NOT INITIAL AND lv_disp NA cl_abap_char_utilities=>cr_lf.
      io_server->response->set_header_field( name = 'Content-Disposition' value = lv_disp ).
    ENDIF.
    IF lv_cache IS NOT INITIAL AND lv_cache NA cl_abap_char_utilities=>cr_lf.
      io_server->response->set_header_field( name = 'Cache-Control' value = lv_cache ).
    ENDIF.
    " Admin reads: the version for a later change (If-Match)
    IF lv_etag IS NOT INITIAL AND strlen( lv_etag ) <= 40 AND lv_etag CO 'W/"0123456789'.
      io_server->response->set_header_field( name = 'ETag' value = lv_etag ).
    ENDIF.
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_data( lv_body ).
  ENDMETHOD.


  METHOD if_http_extension~handle_request.
    DATA lv_corr     TYPE string.
    DATA lv_path     TYPE string.
    DATA lv_identity TYPE string.
    DATA lv_method   TYPE string.
    DATA lv_csrf_in  TYPE string.
    DATA lv_csrf_out TYPE string.
    DATA lo_auth     TYPE REF TO ycl_monx_auth.
    DATA lo_csrf     TYPE REF TO ycl_monx_csrf.
    DATA lv_approved TYPE string.
    DATA lv_body_text TYPE string.
    DATA lv_length_c TYPE string.
    DATA lv_length   TYPE i.
    DATA lv_max      TYPE i.

    lv_corr = new_correlation_id( ).

    " Only /v1/... paths made of safe characters are forwarded
    lv_path = server->request->get_header_field( '~path_info' ).
    IF is_valid_path( lv_path ) = abap_false.
      reply( io_server = server iv_status = 404 iv_error = `unknown_path` iv_corr = lv_corr ).
      RETURN.
    ENDIF.
    " The relay endpoint is used by this handler only, never by the browser
    IF lv_path CP '/v1/chat/relay*'.
      reply( io_server = server iv_status = 404 iv_error = `unknown_path` iv_corr = lv_corr ).
      RETURN.
    ENDIF.

    CREATE OBJECT lo_auth.

    " Gate 1: nobody reaches monX without YMONX USE
    IF lo_auth->has_function( ycl_monx_auth=>gc_function-use ) = abap_false.
      reply( io_server = server iv_status = 403 iv_error = `not_authorized` iv_corr = lv_corr ).
      RETURN.
    ENDIF.


        " monX Coder's address: answered here, never forwarded to Azure (USE is enough)
    " monX Coder: answered here, never forwarded to Azure (USE is enough)
    IF lv_path = '/v1/coder' OR lv_path CP '/v1/coder/*'.
      lv_method = server->request->get_header_field( '~request_method' ).
      TRANSLATE lv_method TO UPPER CASE.
      IF lv_method <> 'GET'.
        server->response->set_header_field( name = 'Allow' value = 'GET' ).
        reply( io_server = server iv_status = 405 iv_error = `method_not_allowed` iv_corr = lv_corr ).
        RETURN.
      ENDIF.
      CASE lv_path.
        WHEN '/v1/coder'.
          coder_url( io_server = server iv_corr = lv_corr ).
        WHEN '/v1/coder/launch'.
          coder_launch( io_server = server iv_corr = lv_corr ).
        WHEN '/v1/coder/whoami'.
          coder_whoami( io_server = server iv_corr = lv_corr ).
        WHEN OTHERS.
          reply( io_server = server iv_status = 404 iv_error = `unknown_path` iv_corr = lv_corr ).
      ENDCASE.
      RETURN.
    ENDIF.


    " Gate 3: development endpoints need YMONX DEV (Azure and YCL_MONX_DEV check again)
    IF lv_path CP '/v1/dev*'
       AND lo_auth->has_function( ycl_monx_auth=>gc_function-dev ) = abap_false.
      reply( io_server = server iv_status = 403 iv_error = `not_authorized` iv_corr = lv_corr ).
      RETURN.
    ENDIF.

    " Gate 2: admin endpoints need YMONX ADMIN (Azure checks the same again)
    IF lv_path CP '/v1/admin*'
       AND lo_auth->has_function( ycl_monx_auth=>gc_function-admin ) = abap_false.
      reply( io_server = server iv_status = 403 iv_error = `not_authorized` iv_corr = lv_corr ).
      RETURN.
    ENDIF.

    " Body size: 11 MB for file uploads, 1 MB for everything else (checked before the body is read)
    lv_length_c = server->request->get_header_field( 'content-length' ).
    CONDENSE lv_length_c.
    IF lv_length_c CO '0123456789' AND lv_length_c IS NOT INITIAL.
      lv_length = lv_length_c.
    ELSE.
      lv_length = 0.
    ENDIF.
    IF lv_path CP '/v1/files*'.
      lv_max = gc_max_file_body.
    ELSEIF lv_path CP '/v1/dev/source/*'.
      lv_max = gc_max_source_body.
    ELSE.
      lv_max = gc_max_body.
    ENDIF.
    IF lv_length > lv_max.
      reply( io_server = server iv_status = 413 iv_error = `payload_too_large` iv_corr = lv_corr ).
      RETURN.
    ENDIF.

    " CSRF: GET may fetch a token, every other method must present it
    lv_method = server->request->get_header_field( '~request_method' ).
    TRANSLATE lv_method TO UPPER CASE.
    lv_csrf_in = server->request->get_header_field( ycl_monx_csrf=>gc_header ).
    CREATE OBJECT lo_csrf.
    IF lv_method = 'GET' OR lv_method = 'HEAD'.
      TRANSLATE lv_csrf_in TO LOWER CASE.
      IF lv_csrf_in = ycl_monx_csrf=>gc_fetch.
        lv_csrf_out = lo_csrf->fetch( ).
        IF lv_csrf_out IS INITIAL.
          reply( io_server = server iv_status = 500 iv_error = `csrf_unavailable` iv_corr = lv_corr ).
          RETURN.
        ENDIF.
      ENDIF.
    ELSEIF lo_csrf->is_valid( lv_csrf_in ) = abap_false.
      server->response->set_header_field( name  = ycl_monx_csrf=>gc_header
                                          value = ycl_monx_csrf=>gc_required ).
      reply( io_server = server iv_status = 403 iv_error = `csrf_required` iv_corr = lv_corr ).
      RETURN.
    ENDIF.

    lv_identity = lo_auth->identity_header( ).
    IF lv_identity IS INITIAL.
      reply( io_server = server iv_status = 431 iv_error = `identity_too_large` iv_corr = lv_corr ).
      RETURN.
    ENDIF.

        " monX Coder: the user's own source stays in SAP, nothing goes to Azure
      IF lv_method = 'POST'
       AND ( lv_path = '/v1/dev/source/save'
          OR lv_path = '/v1/dev/source/check'
          OR lv_path = '/v1/dev/source/write' ).
      source_local( io_server = server iv_path = lv_path iv_corr = lv_corr ).
      RETURN.
    ENDIF.
    " monX Coder writes through ADT in the user's own session; the log stays in SAP (YMONX DEV checked above)
    IF lv_method = 'POST' AND lv_path = '/v1/dev/log'.
      dev_log( io_server = server iv_corr = lv_corr ).
      RETURN.
    ENDIF.



    " Approval of AI-written code: the browser sends the SHA-256 of the source the user saw. SAP
    " keeps it for this request only; YCL_MONX_DEV writes nothing whose hash differs.
    CLEAR lv_approved.
    IF lv_path = '/v1/dev/approve' AND lv_method = 'POST'.
      lv_body_text = server->request->get_cdata( ).
      FIND REGEX '"sha256"\s*:\s*"([0-9a-fA-F]{64})"' IN lv_body_text SUBMATCHES lv_approved.
    ENDIF.

    forward( io_server   = server
             iv_path     = lv_path
             iv_identity = lv_identity
             iv_corr     = lv_corr
             iv_approved = lv_approved ).

    IF lv_csrf_out IS NOT INITIAL.
      server->response->set_header_field( name  = ycl_monx_csrf=>gc_header
                                          value = lv_csrf_out ).
    ENDIF.
  ENDMETHOD.


  METHOD is_valid_path.
    rv_ok = abap_false.
    IF iv_path IS INITIAL OR iv_path CN gc_path_chars OR iv_path CS '//'.
      RETURN.
    ENDIF.
    IF iv_path = '/v1' OR iv_path CP '/v1/*'.
      rv_ok = abap_true.
    ENDIF.
  ENDMETHOD.


  METHOD new_correlation_id.
    DATA lv_guid TYPE guid_32.

    CALL FUNCTION 'GUID_CREATE'
      IMPORTING
        ev_guid_32 = lv_guid.
    rv_corr = lv_guid.
    TRANSLATE rv_corr TO LOWER CASE.
  ENDMETHOD.


  METHOD reply.
    DATA lv_body   TYPE string.
    DATA lv_reason TYPE string.

    CONCATENATE '{"error":"' iv_error '","correlationId":"' iv_corr '"}' INTO lv_body.
    lv_reason = iv_error.

    io_server->response->set_header_field( name = 'Content-Type'          value = 'application/json; charset=utf-8' ).
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_cdata( lv_body ).
    io_server->response->set_status( code = iv_status reason = lv_reason ).
  ENDMETHOD.


      METHOD source_local.
    DATA lo_dev   TYPE REF TO ycl_monx_dev.
    DATA lv_body  TYPE string.
    DATA lv_hash  TYPE string.
    DATA lv_json  TYPE string.
    DATA lv_rest  TYPE string.
    DATA lv_name  TYPE string.
    DATA lv_b64   TYPE string.
    DATA lv_x     TYPE xstring.
    DATA lv_src   TYPE string.
    DATA lt_src   TYPE STANDARD TABLE OF string WITH DEFAULT KEY.
    DATA lv_prog  TYPE progname.
    DATA lv_obj   TYPE dwinactiv-obj_name.
    DATA lv_pkg     TYPE devclass.
    DATA lv_korr    TYPE tdevc-korrflag.
    DATA lv_trkorr  TYPE trkorr.
    DATA lv_req     TYPE trkorr.
    DATA lv_task    TYPE trkorr.
    DATA lv_locked  TYPE trkorr.
    DATA lv_strkorr TYPE trkorr.
    DATA lv_owner   TYPE e070-as4user.
    DATA lv_func    TYPE e070-trfunction.
    DATA lv_stat    TYPE e070-trstatus.
    DATA lv_err     TYPE string.
    DATA lv_errmsg  TYPE string.

    lv_body = io_server->request->get_cdata( ).
    FIND REGEX '"name"\s*:\s*"([A-Za-z0-9_/]+)"' IN lv_body SUBMATCHES lv_name.
    lv_prog = to_upper( lv_name ).
    lv_obj  = lv_prog.
    CREATE OBJECT lo_dev.

    IF iv_path = '/v1/dev/source/save'.
      " Kaydet (SE38 gibi): bütün kontroller, ama sözdizimi hatası kaydı engellemez -> inaktif
      lv_json = lo_dev->check_source( lv_body ).
      lv_rest = lv_json.
      REPLACE ALL OCCURRENCES OF '"code":"syntax_error"' IN lv_rest WITH ``.
      REPLACE ALL OCCURRENCES OF '"code":"syntax_error_in_interface"' IN lv_rest WITH ``.
      " Transport, as SE38's Save: a transportable package records the change in the user's task
      " (local packages take none). Same rules as YCL_MONX_DEV's activation.
      IF lv_rest NS '"code":"'.
        SELECT SINGLE devclass FROM tadir INTO lv_pkg
          WHERE pgmid = 'R3TR' AND object = 'PROG' AND obj_name = lv_prog.
        IF lv_pkg IS NOT INITIAL AND lv_pkg(1) <> '$'.
          SELECT SINGLE korrflag FROM tdevc INTO lv_korr WHERE devclass = lv_pkg.
        ENDIF.
        IF lv_korr = 'X'.
          FIND REGEX '"transport"\s*:\s*"([A-Z0-9]{10})"' IN lv_body SUBMATCHES lv_trkorr.
          FIND REGEX '"locked_in"\s*:\s*"([A-Z0-9]{10})"' IN lv_json SUBMATCHES lv_locked.
          IF lv_trkorr IS INITIAL.
            lv_err = `transport_required`.
            lv_errmsg = |Package { lv_pkg } is transportable: a transport request is required.|.
          ELSE.
            SELECT SINGLE strkorr as4user trfunction trstatus FROM e070
              INTO (lv_strkorr, lv_owner, lv_func, lv_stat) WHERE trkorr = lv_trkorr.
            IF sy-subrc <> 0 OR ( lv_stat <> 'D' AND lv_stat <> 'L' ).
              lv_err = `transport_not_modifiable`.
              lv_errmsg = |Transport { lv_trkorr } does not exist or is released.|.
            ELSEIF lv_strkorr IS NOT INITIAL AND lv_owner = sy-uname AND ( lv_func = 'S' OR lv_func = 'R' ).
              lv_req  = lv_strkorr.
              lv_task = lv_trkorr.
            ELSE.
              IF lv_strkorr IS NOT INITIAL.
                lv_req = lv_strkorr.
              ELSE.
                lv_req = lv_trkorr.
              ENDIF.
              SELECT trkorr FROM e070 INTO lv_task UP TO 1 ROWS
                WHERE strkorr = lv_req AND as4user = sy-uname
                  AND trstatus IN ('D', 'L') AND trfunction IN ('S', 'R')
                ORDER BY PRIMARY KEY.
              ENDSELECT.
            ENDIF.
            IF lv_err IS INITIAL AND lv_locked IS NOT INITIAL AND lv_locked <> lv_req.
              lv_err = `locked_in_other_request`.
              lv_errmsg = |{ lv_prog } is locked in request { lv_locked }; save it with that request.|.
            ENDIF.
            IF lv_err IS INITIAL AND lv_task IS INITIAL.
              CALL FUNCTION 'TR_INSERT_NEW_COMM'
                EXPORTING
                  wi_kurztext   = 'monX'
                  wi_trfunction = 'S'
                  wi_strkorr    = lv_req
                IMPORTING
                  we_trkorr     = lv_task
                EXCEPTIONS
                  OTHERS        = 1.
              IF sy-subrc <> 0 OR lv_task IS INITIAL.
                lv_err = `task_not_created`.
                lv_errmsg = |No task could be opened for { sy-uname } under { lv_req }.|.
              ENDIF.
            ENDIF.
          ENDIF.
        ENDIF.
      ENDIF.
      IF lv_err IS NOT INITIAL.
        lv_json = |\{"ok":false,"name":"{ lv_prog }","errors":[\{"code":"{ lv_err }","message":"{ escape( val = lv_errmsg format = cl_abap_format=>e_json_string ) }"\}]\}|.
      ELSEIF lv_rest NS '"code":"'.
        FIND REGEX '"source_b64"\s*:\s*"([A-Za-z0-9+/=]*)"' IN lv_body SUBMATCHES lv_b64.
        CALL FUNCTION 'SSFC_BASE64_DECODE'
          EXPORTING b64data = lv_b64
          IMPORTING bindata = lv_x
          EXCEPTIONS OTHERS = 1.
        IF sy-subrc = 0.
          lv_src = cl_abap_codepage=>convert_from( lv_x ).
        ENDIF.
        REPLACE ALL OCCURRENCES OF cl_abap_char_utilities=>cr_lf IN lv_src WITH cl_abap_char_utilities=>newline.
        SPLIT lv_src AT cl_abap_char_utilities=>newline INTO TABLE lt_src.

        CALL FUNCTION 'RS_ACCESS_PERMISSION'
          EXPORTING
            mode                    = 'MODIFY'
            object                  = lv_prog
            object_class            = 'ABAP'
            global_lock             = 'X'
            authority_check         = 'X'
            suppress_corr_check     = 'X'
            suppress_language_check = 'X'
            suppress_extend_dialog  = 'X'
          EXCEPTIONS
            OTHERS                  = 1.
        IF sy-subrc <> 0.
          lv_json = |\{"ok":false,"name":"{ lv_prog }","errors":[\{"code":"locked_or_not_permitted","message":"{ sy-msgid } { sy-msgno }"\}]\}|.
        ELSE.
          IF lv_task IS NOT INITIAL.
            " The change goes into the user's task (the object is locked in that request from now on)
            CALL FUNCTION 'RS_CORR_INSERT'
              EXPORTING
                object          = lv_prog
                object_class    = 'ABAP'
                mode            = space
                global_lock     = 'X'
                devclass        = lv_pkg
                korrnum         = lv_task
                author          = sy-uname
                suppress_dialog = 'X'
              IMPORTING
                korrnum         = lv_task
              EXCEPTIONS
                OTHERS          = 1.
            IF sy-subrc <> 0.
              lv_err = `transport_refused`.
            ENDIF.
          ENDIF.
          IF lv_err IS NOT INITIAL.
            lv_json = |\{"ok":false,"name":"{ lv_prog }","errors":[\{"code":"transport_refused","message":"{ sy-msgid } { sy-msgno } { sy-msgv1 }"\}]\}|.
          ELSE.
          INSERT REPORT lv_prog FROM lt_src STATE 'I'.
          IF sy-subrc = 0.
            CALL FUNCTION 'RS_INSERT_INTO_WORKING_AREA'
              EXPORTING
                object   = 'REPS'
                obj_name = lv_obj
              EXCEPTIONS
                OTHERS   = 0.
            COMMIT WORK AND WAIT.
            lv_json = |\{"ok":true,"name":"{ lv_prog }","saved":"inactive","package":"{ lv_pkg }","transport":"{ lv_req }","task":"{ lv_task }","errors":[]\}|.
          ELSE.
            lv_json = |\{"ok":false,"name":"{ lv_prog }","errors":[\{"code":"write_failed","message":"INSERT REPORT failed."\}]\}|.
          ENDIF.
          ENDIF.
          CALL FUNCTION 'RS_ACCESS_PERMISSION'
            EXPORTING mode = 'FREE' object = lv_prog object_class = 'ABAP' dequeue_synchron = 'X'
            EXCEPTIONS OTHERS = 0.
        ENDIF.
      ENDIF.

    ELSEIF iv_path = '/v1/dev/source/check'.
      lv_json = lo_dev->check_source( lv_body ).

    ELSE.
      " Aktive et (SE38 gibi): Mert abinin WRITE_SOURCE'u aktif yazar, sonra inaktif sürüm silinir
      FIND REGEX '"sha256"\s*:\s*"([0-9a-fA-F]{64})"' IN lv_body SUBMATCHES lv_hash.
      lv_json = lo_dev->write_source( iv_data = lv_body iv_approved = lv_hash ).
      IF lv_json CS '"ok":true' AND lv_body CS '"drop_inactive":"X"'.
        DELETE REPORT lv_prog STATE 'I'.
        CALL FUNCTION 'RS_DELETE_FROM_WORKING_AREA'
          EXPORTING
            object                 = 'REPS'
            obj_name               = lv_obj
            immediate              = 'X'
            actualize_working_area = 'X'
          EXCEPTIONS
            OTHERS                 = 0.
        COMMIT WORK.
      ENDIF.
    ENDIF.

    io_server->response->set_header_field( name = 'Content-Type'          value = 'application/json; charset=utf-8' ).
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_cdata( lv_json ).
    io_server->response->set_status( code = 200 reason = 'OK' ).
  ENDMETHOD.


  METHOD coder_url.
    DATA lv_host TYPE string.
    DATA lv_url  TYPE string.
    DATA lv_body TYPE string.

    IF coder_address( ) IS INITIAL.
      reply( io_server = io_server iv_status = 404 iv_error = `coder_not_configured` iv_corr = iv_corr ).
      RETURN.
    ENDIF.

    " This SAP system as the browser reached it (Host header: host and port)
    lv_host = io_server->request->get_header_field( 'host' ).
    IF lv_host IS INITIAL
       OR lv_host CN 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-:[]'.
      reply( io_server = io_server iv_status = 400 iv_error = `invalid_host` iv_corr = iv_corr ).
      RETURN.
    ENDIF.
    lv_url = |https://{ lv_host }/sap/bc/ymonx/v1/coder/launch?sap-client={ sy-mandt }|.
    lv_body = |\{"url":"{ escape( val = lv_url format = cl_abap_format=>e_json_string ) }"\}|.

    io_server->response->set_header_field( name = 'Content-Type'          value = 'application/json; charset=utf-8' ).
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_cdata( lv_body ).
    io_server->response->set_status( code = 200 reason = 'OK' ).
  ENDMETHOD.


      METHOD coder_address.
    DATA lv_low TYPE tvarvc-low.

    " STVARV parameter: one value per system and client
    SELECT SINGLE low FROM tvarvc INTO lv_low
      WHERE name = 'YMONX_CODER_URL' AND type = 'P' AND numb = '0000'.
    IF sy-subrc = 0.
      rv_url = lv_low.
      CONDENSE rv_url.
    ENDIF.
    " Only an https address is used
    IF rv_url NP 'https://*'.
      CLEAR rv_url.
    ENDIF.
  ENDMETHOD.


   METHOD coder_launch.
    DATA lv_coder  TYPE string.
    DATA lv_rest   TYPE string.
    DATA lv_ticket TYPE string.
    DATA lv_target TYPE string.

    lv_coder = coder_address( ).
    IF lv_coder IS INITIAL.
      html_page( io_server = io_server iv_status = 404 iv_corr = iv_corr
                 iv_text = `monX Coder bu sistem için yapılandırılmamış (STVARV: YMONX_CODER_URL).` ).
      RETURN.
    ENDIF.
    " Any fragment of the address is dropped
    SPLIT lv_coder AT '#' INTO lv_coder lv_rest.

    " Short-lived, one-time ticket for the logged-on user; never logged
    TRY.
        lv_ticket = cl_reentrance_ticket=>create( ).
      CATCH cx_reentrance_ticket.
        html_page( io_server = io_server iv_status = 500 iv_corr = iv_corr
                   iv_text = `monX Coder için oturum bileti oluşturulamadı. SAP yöneticinize başvurun.` ).
        RETURN.
    ENDTRY.

    " monX Coder's server presents the ticket to SAP once (query parameter sso); no-store and
    " no-referrer keep it out of caches and Referer headers
    IF lv_coder CS '?'.
      lv_target = |{ lv_coder }&sso={ escape( val = lv_ticket format = cl_abap_format=>e_url_full ) }|.
    ELSE.
      lv_target = |{ lv_coder }?sso={ escape( val = lv_ticket format = cl_abap_format=>e_url_full ) }|.
    ENDIF.
    CLEAR lv_ticket.

    io_server->response->set_header_field( name = 'Location'              value = lv_target ).
    io_server->response->set_header_field( name = 'Cache-Control'         value = 'no-store' ).
    io_server->response->set_header_field( name = 'Referrer-Policy'       value = 'no-referrer' ).
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_status( code = 302 reason = 'Found' ).
    CLEAR lv_target.
  ENDMETHOD.


  METHOD coder_whoami.
    DATA lv_body TYPE string.

    lv_body = |\{"user":"{ escape( val = |{ sy-uname }| format = cl_abap_format=>e_json_string ) }",|
           && |"client":"{ sy-mandt }"\}|.

    io_server->response->set_header_field( name = 'Content-Type'          value = 'application/json; charset=utf-8' ).
    io_server->response->set_header_field( name = 'Cache-Control'         value = 'no-store' ).
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_cdata( lv_body ).
    io_server->response->set_status( code = 200 reason = 'OK' ).
  ENDMETHOD.


  METHOD html_page.
    DATA lv_html TYPE string.

    lv_html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>monX Coder</title></head>`
           && `<body style="font-family:sans-serif;padding:2rem"><h1>monX Coder</h1><p>`
           && escape( val = iv_text format = cl_abap_format=>e_html_text )
           && `</p><p style="color:#666">Correlation ID: ` && iv_corr && `</p></body></html>`.

    io_server->response->set_header_field( name = 'Content-Type'          value = 'text/html; charset=utf-8' ).
    io_server->response->set_header_field( name = 'Cache-Control'         value = 'no-store' ).
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_cdata( lv_html ).
    io_server->response->set_status( code = iv_status reason = '' ).
  ENDMETHOD.
  METHOD dev_log.
    DATA lv_body TYPE string.
    DATA lv_v    TYPE string.
    DATA lv_b64  TYPE string.
    DATA lv_x    TYPE xstring.
    DATA lv_n    TYPE string.
    DATA ls_log  TYPE ymonx_t_devlog.

    lv_body = io_server->request->get_cdata( ).
    FIND REGEX '"action"\s*:\s*"([a-z_]{1,30})"' IN lv_body SUBMATCHES lv_v.
    IF lv_v IS INITIAL.
      reply( io_server = io_server iv_status = 400 iv_error = `invalid_body` iv_corr = iv_corr ).
      RETURN.
    ENDIF.
    IF lv_v <> 'precheck'.
      ls_log-action = lv_v.
      CLEAR lv_v.
      FIND REGEX '"objtype"\s*:\s*"([A-Z0-9]{4})"' IN lv_body SUBMATCHES lv_v.
      ls_log-objtype = lv_v.
      CLEAR lv_v.
      FIND REGEX '"name"\s*:\s*"([A-Za-z0-9_/]{1,40})"' IN lv_body SUBMATCHES lv_v.
      ls_log-objname = to_upper( lv_v ).
      CLEAR lv_v.
      FIND REGEX '"package"\s*:\s*"([A-Za-z0-9_$/]{1,30})"' IN lv_body SUBMATCHES lv_v.
      ls_log-devclass = to_upper( lv_v ).
      CLEAR lv_v.
      FIND REGEX '"transport"\s*:\s*"([A-Z0-9]{10})"' IN lv_body SUBMATCHES lv_v.
      ls_log-trkorr = lv_v.
      CLEAR lv_v.
      FIND REGEX '"status"\s*:\s*"(OK|FAILED)"' IN lv_body SUBMATCHES lv_v.
      ls_log-status = lv_v.
      CLEAR lv_v.
      FIND REGEX '"sha256"\s*:\s*"([0-9a-f]{64})"' IN lv_body SUBMATCHES lv_v.
      ls_log-sha_new = lv_v.
      CLEAR lv_n.
      FIND REGEX '"lines_new"\s*:\s*([0-9]{1,7})' IN lv_body SUBMATCHES lv_n.
      ls_log-lines_new = lv_n.
      CLEAR lv_n.
      FIND REGEX '"lines_old"\s*:\s*([0-9]{1,7})' IN lv_body SUBMATCHES lv_n.
      ls_log-lines_old = lv_n.
      FIND REGEX '"prev_b64"\s*:\s*"([A-Za-z0-9+/=]*)"' IN lv_body SUBMATCHES lv_b64.
      IF lv_b64 IS NOT INITIAL.
        CALL FUNCTION 'SSFC_BASE64_DECODE'
          EXPORTING b64data = lv_b64
          IMPORTING bindata = lv_x
          EXCEPTIONS OTHERS = 1.
        IF sy-subrc = 0.
          ls_log-prev_source = cl_abap_codepage=>convert_from( lv_x ).
        ENDIF.
      ENDIF.
      IF ls_log-objname IS INITIAL OR ls_log-status IS INITIAL.
        reply( io_server = io_server iv_status = 400 iv_error = `invalid_body` iv_corr = iv_corr ).
        RETURN.
      ENDIF.
      TRY.
          ls_log-log_id = cl_system_uuid=>create_uuid_c32_static( ).
        CATCH cx_uuid_error.
          ls_log-log_id = |{ sy-datum }{ sy-uzeit }{ sy-uname }|.
      ENDTRY.
      GET TIME STAMP FIELD ls_log-created_at.
      ls_log-uname = sy-uname.
      INSERT ymonx_t_devlog FROM ls_log.
      COMMIT WORK.
    ENDIF.

    io_server->response->set_header_field( name = 'Content-Type'          value = 'application/json; charset=utf-8' ).
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_cdata( |\{"ok":true,"user":"{ sy-uname }"\}| ).
    io_server->response->set_status( code = 200 reason = 'OK' ).
  ENDMETHOD.
ENDCLASS.