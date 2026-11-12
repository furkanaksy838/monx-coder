*----------------------------------------------------------------------*
* YCL_MONX_HTTP: pass If-Match / ETag through the relay (method FORWARD)
*
* The monX brain's admin changes (PUT /v1/admin/config/...) need the version
* they are based on in If-Match (otherwise 428 if_match_required); its reads
* answer with that version in ETag. The relay copied neither. Used by monX
* Coder's model menu (active model = config install/models) and by the Fiori
* admin app. Only a version tag passes (digits, quotes, W/), at most 40 chars.
*
* SE24 > YCL_MONX_HTTP > Change. Three places in METHOD forward, marked 1-3.
* Then Check (Ctrl+F2) and Activate (Ctrl+F3).
*----------------------------------------------------------------------*


*----------------------------------------------------------------------*
* 1) Declarations: after   DATA lv_cache  TYPE string.
*----------------------------------------------------------------------*
    DATA lv_match  TYPE string.
    DATA lv_etag   TYPE string.


*----------------------------------------------------------------------*
* 2) Request: right after the Content-Type block
*        lv_ctype = io_server->request->get_header_field( 'content-type' ).
*        IF lv_ctype IS NOT INITIAL.
*          lo_client->request->set_header_field( name = 'Content-Type' value = lv_ctype ).
*        ENDIF.
*----------------------------------------------------------------------*
    " Admin changes: version the change is based on (optimistic locking); only a version tag passes
    lv_match = io_server->request->get_header_field( 'if-match' ).
    IF lv_match IS NOT INITIAL AND strlen( lv_match ) <= 40 AND lv_match CO 'W/"0123456789'.
      lo_client->request->set_header_field( name = 'If-Match' value = lv_match ).
    ENDIF.


*----------------------------------------------------------------------*
* 3a) Response: after   lv_cache = lo_client->response->get_header_field( 'cache-control' ).
*----------------------------------------------------------------------*
    lv_etag  = lo_client->response->get_header_field( 'etag' ).


*----------------------------------------------------------------------*
* 3b) Response: right before the method's last two lines
*        io_server->response->set_header_field( name = 'X-Monx-Correlation-Id' value = iv_corr ).
*        io_server->response->set_data( lv_body ).
*----------------------------------------------------------------------*
    " Admin reads: the version for a later change (If-Match)
    IF lv_etag IS NOT INITIAL AND strlen( lv_etag ) <= 40 AND lv_etag CO 'W/"0123456789'.
      io_server->response->set_header_field( name = 'ETag' value = lv_etag ).
    ENDIF.
