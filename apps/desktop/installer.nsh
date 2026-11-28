; SPDX-License-Identifier: AGPL-3.0-or-later
;
; What the app adds to the user's registry as the person makes it the
; system's web browser (src/defaultBrowser.ts), removed as it is uninstalled.
; Not on an update, whose uninstall of the version before keeps it.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\J3Bots"
    DeleteRegKey HKCU "Software\Classes\J3BotsURL"
    DeleteRegValue HKCU "Software\RegisteredApplications" "J3 Bots"
  ${endIf}
!macroend
