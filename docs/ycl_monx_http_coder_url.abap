*----------------------------------------------------------------------*
* YCL_MONX_HTTP: GET /v1/coder - where monX Coder runs for this system
*
* monX Yönetim shows the "monX Coder" menu item with this address and opens
* it in a new tab. Answered in SAP; never forwarded to Azure. Gate 1 (USE)
* is enough.
*   GET  -> 200 {"url":"https://..."}            parameter set to an https address
*        -> 404 {"error":"coder_not_configured"} missing, empty or not https
*   other methods -> 405 (Allow: GET)
* The address is the STVARV parameter YMONX_CODER_URL (table TVARVC, type P).
* TVARVC is client-specific and every system has its own, so the value is
* per system (sy-sysid) and client (sy-mandt). TVARVC-LOW is CHAR 255.
*
* SE24 > YCL_MONX_HTTP > Change > "Source Code-Based". Three places, marked
* 1, 2, 3 below. Then Check (Ctrl+F2) and Activate (Ctrl+F3).
*----------------------------------------------------------------------*


*----------------------------------------------------------------------*
* 1) PRIVATE SECTION: after the declaration of METHODS source_local
*    (after its line   iv_corr   TYPE string.  )
*----------------------------------------------------------------------*
    "! GET /v1/coder: monX Coder's address for this system (STVARV parameter YMONX_CODER_URL).
    METHODS coder_url
      IMPORTING io_server TYPE REF TO if_http_server
                iv_corr   TYPE string.


*----------------------------------------------------------------------*
* 2) METHOD if_http_extension~handle_request: right after Gate 1
*        IF lo_auth->has_function( ycl_monx_auth=>gc_function-use ) = abap_false.
*          reply( ... `not_authorized` ... ).
*          RETURN.
*        ENDIF.
*    and before the comment  " Gate 3: development endpoints ...
*----------------------------------------------------------------------*
    " monX Coder's address: answered here, never forwarded to Azure (USE is enough)
    IF lv_path = '/v1/coder'.
      lv_method = server->request->get_header_field( '~request_method' ).
      TRANSLATE lv_method TO UPPER CASE.
      IF lv_method = 'GET'.
        coder_url( io_server = server iv_corr = lv_corr ).
      ELSE.
        server->response->set_header_field( name = 'Allow' value = 'GET' ).
        reply( io_server = server iv_status = 405 iv_error = `method_not_allowed` iv_corr = lv_corr ).
      ENDIF.
      RETURN.
    ENDIF.


*----------------------------------------------------------------------*
* 3) IMPLEMENTATION: new method, e.g. right before ENDCLASS.
*----------------------------------------------------------------------*
  METHOD coder_url.
    DATA lv_low  TYPE tvarvc-low.
    DATA lv_url  TYPE string.
    DATA lv_body TYPE string.

    " STVARV parameter: one value per system and client
    SELECT SINGLE low FROM tvarvc INTO lv_low
      WHERE name = 'YMONX_CODER_URL' AND type = 'P' AND numb = '0000'.
    IF sy-subrc = 0.
      lv_url = lv_low.
      CONDENSE lv_url.
    ENDIF.

    " Only an https address is handed out (the browser opens it as a new tab)
    IF lv_url IS INITIAL OR lv_url NP 'https://*'.
      reply( io_server = io_server iv_status = 404 iv_error = `coder_not_configured` iv_corr = iv_corr ).
      RETURN.
    ENDIF.

    lv_body = |\{"url":"{ escape( val = lv_url format = cl_abap_format=>e_json_string ) }"\}|.

    io_server->response->set_header_field( name = 'Content-Type'          value = 'application/json; charset=utf-8' ).
    io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
    io_server->response->set_cdata( lv_body ).
    io_server->response->set_status( code = 200 reason = 'OK' ).
  ENDMETHOD.
