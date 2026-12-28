!include LogicLib.nsh
!include WinMessages.nsh
!include WordFunc.nsh

!define OPS_CLI_KEY "Software\${MANUFACTURER}\${PRODUCTNAME} CLI"
!define OPS_CLI_OWNED "PathEntry"

!macro OPS_CLI_PATH_READ
  StrCpy $R3 0
  ClearErrors
  ReadRegStr $R0 HKCU "Environment" "Path"
  ${If} ${Errors}
    StrCpy $R0 ""
    StrCpy $R3 1
    StrCpy $R4 0
    ${Do}
      ClearErrors
      EnumRegValue $R5 HKCU "Environment" $R4
      ${If} ${Errors}
        ${ExitDo}
      ${EndIf}
      ${If} $R5 == "Path"
        StrCpy $R3 0
        ${ExitDo}
      ${EndIf}
      IntOp $R4 $R4 + 1
    ${Loop}
  ${Else}
    StrLen $R2 $R0
    IntOp $R2 $R2 + 2
    ${If} $R2 < ${NSIS_MAX_STRLEN}
      StrCpy $R3 1
    ${EndIf}
  ${EndIf}
!macroend

!macro OPS_CLI_PATH_WRITE VALUE
  ${If} ${VALUE} == ""
    DeleteRegValue HKCU "Environment" "Path"
  ${Else}
    WriteRegExpandStr HKCU "Environment" "Path" "${VALUE}"
  ${EndIf}
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=500
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ClearErrors
  ReadRegStr $R1 HKCU "${OPS_CLI_KEY}" "${OPS_CLI_OWNED}"
  ${If} ${Errors}
    !insertmacro OPS_CLI_PATH_READ
    ${If} $R3 = 1
      StrLen $R2 $R0
      StrLen $R4 $INSTDIR
      IntOp $R2 $R2 + $R4
      IntOp $R2 $R2 + 4
      ${WordReplace} ";$R0;" ";$INSTDIR;" ";" "+" $R1
      ${If} $R2 < ${NSIS_MAX_STRLEN}
      ${AndIf} $R1 == ";$R0;"
        ${If} $R0 == ""
          StrCpy $R0 "$INSTDIR"
        ${Else}
          StrCpy $R0 "$R0;$INSTDIR"
        ${EndIf}
        WriteRegStr HKCU "${OPS_CLI_KEY}" "${OPS_CLI_OWNED}" "$INSTDIR"
        !insertmacro OPS_CLI_PATH_WRITE "$R0"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ClearErrors
    ReadRegStr $R1 HKCU "${OPS_CLI_KEY}" "${OPS_CLI_OWNED}"
    ${IfNot} ${Errors}
      StrCpy $R8 $R1
      !insertmacro OPS_CLI_PATH_READ
      ${If} $R3 = 1
        ${WordReplace} ";$R0;" ";$R8;" ";" "+" $R1
        ${If} $R1 != ";$R0;"
          StrCpy $R1 $R1 "" 1
          StrCpy $R1 $R1 -1
          !insertmacro OPS_CLI_PATH_WRITE "$R1"
        ${EndIf}
        DeleteRegKey HKCU "${OPS_CLI_KEY}"
        DeleteRegKey /ifempty HKCU "Software\${MANUFACTURER}"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
