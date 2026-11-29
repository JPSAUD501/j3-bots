; SPDX-License-Identifier: AGPL-3.0-or-later
;
; The installer's own steps, beside electron-builder's.
;
; J3 Browser: a second entry in the Start menu, beside J3 Bots, that starts
; the app's browser in its own window, or brings it forward (`--browser`,
; src/browserLaunch.ts). It carries the browser window's own taskbar id, so
; the window it opens groups under it, and pins as J3 Browser, with J3
; Browser's own icon from the app's resources (electron-builder.yml). Made
; again by every install and update.
!macro customInstall
  CreateShortCut "$SMPROGRAMS\J3 Browser.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--browser" "$INSTDIR\resources\browser.ico" 0 "" "" "The web, beside your bots"
  ClearErrors
  WinShell::SetLnkAUMI "$SMPROGRAMS\J3 Browser.lnk" "${APP_ID}.browser"
!macroend

; What the app adds to the user's registry as the person makes it the
; system's web browser (src/defaultBrowser.ts), and J3 Browser's entry,
; removed as the app is uninstalled. Not on an update, whose uninstall of the
; version before keeps them.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\J3Bots"
    DeleteRegKey HKCU "Software\Classes\J3BotsURL"
    DeleteRegValue HKCU "Software\RegisteredApplications" "J3 Bots"
    WinShell::UninstShortcut "$SMPROGRAMS\J3 Browser.lnk"
    Delete "$SMPROGRAMS\J3 Browser.lnk"
  ${endIf}
!macroend
