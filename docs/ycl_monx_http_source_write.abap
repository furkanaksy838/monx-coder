*----------------------------------------------------------------------*
* YCL_MONX_HTTP: monX Coder saves and activates the user's own source, as SE38 does
*
*   POST /v1/dev/source/save    SE38 Save: the source becomes the INACTIVE version, also with
*                               syntax errors. All other gates of CHECK_SOURCE still apply
*                               (YMONX DEV, client, Z/Y, S_DEVELOP, program type, lock).
*   POST /v1/dev/source/check   dry run of the activation: gates + syntax check, returns sha256
*   POST /v1/dev/source/write   SE38 Activate: YCL_MONX_DEV->WRITE_SOURCE writes the ACTIVE version
*                               (syntax check, transport, enhancements, YMONX_T_DEVLOG); with
*                               "drop_inactive":"X" the inactive version then goes.
* Body (JSON): name, transport, source_b64 (base64 of UTF-8), and sha256 for write.
* YMONX DEV (gate 3) and CSRF are checked in HANDLE_REQUEST before this; nothing goes to Azure.
* YCL_MONX_DEV itself does not change.
*
* SE24 > YCL_MONX_HTTP > Change > "Source Code-Based" (Kaynak koda dayalı).
* Three places, marked 1, 2, 3 below. If you added an earlier version of this, replace
* those parts with these. Then Check (Ctrl+F2) and Activate (Ctrl+F3).
*----------------------------------------------------------------------*


*----------------------------------------------------------------------*
* 1) PRIVATE SECTION: after the declaration of METHODS forward
*    (after the line   iv_approved TYPE string OPTIONAL.  )
*----------------------------------------------------------------------*
    "! monX Coder: the user's own source, saved, checked or activated in this session.
    METHODS source_local
      IMPORTING io_server TYPE REF TO if_http_server
                iv_path   TYPE string
                iv_corr   TYPE string.


*----------------------------------------------------------------------*
* 2) METHOD if_http_extension~handle_request: right after
*        IF lv_identity IS INITIAL.
*          reply( ... `identity_too_large` ... ).
*          RETURN.
*        ENDIF.
*    and before the comment  " Approval of AI-written code ...
*----------------------------------------------------------------------*
    " monX Coder: the user's own source stays in SAP, nothing goes to Azure
    IF lv_method = 'POST'
       AND ( lv_path = '/v1/dev/source/save'
          OR lv_path = '/v1/dev/source/check'
          OR lv_path = '/v1/dev/source/write' ).
      source_local( io_server = server iv_path = lv_path iv_corr = lv_corr ).
      RETURN.
    ENDIF.


*----------------------------------------------------------------------*
* 3) IMPLEMENTATION: the whole method, e.g. right before ENDCLASS.
*----------------------------------------------------------------------*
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

    lv_body = io_server->request->get_cdata( ).
    FIND REGEX '"name"\s*:\s*"([A-Za-z0-9_/]+)"' IN lv_body SUBMATCHES lv_name.
    lv_prog = to_upper( lv_name ).
    lv_obj  = lv_prog.
    CREATE OBJECT lo_dev.

    IF iv_path = '/v1/dev/source/save'.
      " SE38's Save: every gate of CHECK_SOURCE, except that a syntax error does not stop it
      lv_json = lo_dev->check_source( lv_body ).
      lv_rest = lv_json.
      REPLACE ALL OCCURRENCES OF '"code":"syntax_error"' IN lv_rest WITH ``.
      REPLACE ALL OCCURRENCES OF '"code":"syntax_error_in_interface"' IN lv_rest WITH ``.
      IF lv_rest NS '"code":"'.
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

        " Lock as SE38 does; SAP checks S_DEVELOP itself here too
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
          INSERT REPORT lv_prog FROM lt_src STATE 'I'.
          IF sy-subrc = 0.
            " On the user's worklist of inactive objects, as SE38 puts it
            CALL FUNCTION 'RS_INSERT_INTO_WORKING_AREA'
              EXPORTING
                object   = 'REPS'
                obj_name = lv_obj
              EXCEPTIONS
                OTHERS   = 0.
            COMMIT WORK AND WAIT.
            lv_json = |\{"ok":true,"name":"{ lv_prog }","saved":"inactive","errors":[]\}|.
          ELSE.
            lv_json = |\{"ok":false,"name":"{ lv_prog }","errors":[\{"code":"write_failed","message":"INSERT REPORT failed."\}]\}|.
          ENDIF.
          CALL FUNCTION 'RS_ACCESS_PERMISSION'
            EXPORTING mode = 'FREE' object = lv_prog object_class = 'ABAP' dequeue_synchron = 'X'
            EXCEPTIONS OTHERS = 0.
        ENDIF.
      ENDIF.

    ELSEIF iv_path = '/v1/dev/source/check'.
      lv_json = lo_dev->check_source( lv_body ).

    ELSE.
      " SE38's Activate: the hash of the source the user saw; WRITE_SOURCE writes nothing else
      FIND REGEX '"sha256"\s*:\s*"([0-9a-fA-F]{64})"' IN lv_body SUBMATCHES lv_hash.
      lv_json = lo_dev->write_source( iv_data = lv_body iv_approved = lv_hash ).
      " The active version is written; the inactive one goes, as Activate replaces it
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
