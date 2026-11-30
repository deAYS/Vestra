; The Manager registers vestra: links for the current user; remove them on a real uninstall.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\vestra"
  ${endIf}
!macroend
