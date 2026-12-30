; Ludora.exe is Electron's original, unmodified executable (antivirus software trusts the known file;
; embedding an icon turned it into a "never seen before" file and caused false positives).
; That's why the shortcuts and the Programs list get their icon from a separate .ico file.
; The AUMI stays "com.gamecenter.app" from the app's old name, so notifications and taskbar grouping keep working.

!macro customInstall
  ; shortcuts from the old name (GameCenter) point to an exe that no longer exists
  Delete "$DESKTOP\GameCenter.lnk"
  Delete "$SMPROGRAMS\GameCenter.lnk"
  ; an update keeps the user's shortcuts where they are (recreating one moves it on the desktop)
  ${IfNot} ${FileExists} "$DESKTOP\Ludora.lnk"
    CreateShortCut "$DESKTOP\Ludora.lnk" "$INSTDIR\Ludora.exe" "" "$INSTDIR\resources\icon.ico" 0
    WinShell::SetLnkAUMI "$DESKTOP\Ludora.lnk" "com.gamecenter.app"
  ${EndIf}
  ${IfNot} ${FileExists} "$SMPROGRAMS\Ludora.lnk"
    CreateShortCut "$SMPROGRAMS\Ludora.lnk" "$INSTDIR\Ludora.exe" "" "$INSTDIR\resources\icon.ico" 0
    WinShell::SetLnkAUMI "$SMPROGRAMS\Ludora.lnk" "com.gamecenter.app"
  ${EndIf}
  WriteRegStr SHCTX "${UNINSTALL_REGISTRY_KEY}" "DisplayIcon" "$INSTDIR\resources\icon.ico"
  ; the installer leaves a copy of itself for an update method Ludora doesn't use: about 100 MB of disk space for nothing
  ${If} $installMode == "all"
    SetShellVarContext current
  ${EndIf}
  Delete "$LOCALAPPDATA\ludora-updater\installer.exe"
  RMDir "$LOCALAPPDATA\ludora-updater"
  Delete "$LOCALAPPDATA\gamecenter-updater\installer.exe"
  RMDir "$LOCALAPPDATA\gamecenter-updater"
  ${If} $installMode == "all"
    SetShellVarContext all
  ${EndIf}
!macroend

!macro customUnInstall
  ; during an update the new version reuses the shortcuts; only a real uninstall removes them
  ${IfNot} ${isUpdated}
    Delete "$DESKTOP\Ludora.lnk"
    Delete "$SMPROGRAMS\Ludora.lnk"
  ${EndIf}
!macroend
