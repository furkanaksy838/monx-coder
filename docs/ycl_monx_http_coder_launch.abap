*----------------------------------------------------------------------*
* YCL_MONX_HTTP: monX Coder launch with the Fiori user's SAP identity
*
*   GET /v1/coder          {"url":"https://<this SAP host:port>/sap/bc/ymonx/v1/coder/launch?sap-client=<client>"}
*                          404 coder_not_configured when STVARV YMONX_CODER_URL is not an https address
*   GET /v1/coder/launch   opened by the browser: CL_REENTRANCE_TICKET=>CREATE for the logged-on user,
*                          then 302 to YMONX_CODER_URL?sso=<url-encoded ticket> (&sso= when the address has a query); HTML error page otherwise
*   GET /v1/coder/whoami   {"user":"<sy-uname>","client":"<sy-mandt>"}
*   other methods          405 (Allow: GET); other /v1/coder/* paths 404 unknown_path
* None of these goes to Azure; Gate 1 (USE) is enough. The ticket is never logged; the
* redirect carries Cache-Control: no-store and Referrer-Policy: no-referrer.
*
* Replaces the earlier GET /v1/coder version (docs/ycl_monx_http_coder_url.abap).
* SE24 > YCL_MONX_HTTP > Change > Source Code-Based. Three places; then Ctrl+F2, Ctrl+F3.
*----------------------------------------------------------------------*


*----------------------------------------------------------------------*
* 1) PRIVATE SECTION: replace the declaration of METHODS coder_url (its comment line and
*    three lines) with:
*----------------------------------------------------------------------*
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


*----------------------------------------------------------------------*
* 2) METHOD if_http_extension~handle_request: replace the whole block that starts with
*        " monX Coder's address: answered here, never forwarded to Azure (USE is enough)
*        IF lv_path = '/v1/coder'.
*    and ends with its   RETURN.  ENDIF.   with:
*----------------------------------------------------------------------*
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


*----------------------------------------------------------------------*
* 3) IMPLEMENTATION: replace METHOD coder_url. ... ENDMETHOD. (before ENDCLASS) with:
*----------------------------------------------------------------------*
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
