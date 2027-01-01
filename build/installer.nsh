; Uygulamayı "Birlikte aç" listesine ekler. Hiçbir uzantının varsayılan programını değiştirmez;
; varsayılan yapmak isteyen bunu Windows'tan seçer.
;
; electron-builder, kurulum dosyasının bir kopyasını kendi güncelleyicisi için saklar. O güncelleyici burada
; kullanılmadığından kopya yalnızca yer kaplar (110 MB'tan fazla); kurulurken de kaldırılırken de silinir.
!define MV_STORE "$LOCALAPPDATA\model-viewer-updater"
!define MV_PROGID "ModelViewer.Model"

!macro MvEachExt ACTION
  !insertmacro ${ACTION} "fbx"
  !insertmacro ${ACTION} "glb"
  !insertmacro ${ACTION} "gltf"
  !insertmacro ${ACTION} "vrm"
  !insertmacro ${ACTION} "obj"
  !insertmacro ${ACTION} "stl"
  !insertmacro ${ACTION} "dae"
  !insertmacro ${ACTION} "3ds"
  !insertmacro ${ACTION} "ply"
  !insertmacro ${ACTION} "blend"
  !insertmacro ${ACTION} "usdz"
  !insertmacro ${ACTION} "usd"
  !insertmacro ${ACTION} "usda"
  !insertmacro ${ACTION} "usdc"
  !insertmacro ${ACTION} "3mf"
  !insertmacro ${ACTION} "step"
  !insertmacro ${ACTION} "stp"
  !insertmacro ${ACTION} "iges"
  !insertmacro ${ACTION} "igs"
  !insertmacro ${ACTION} "3dm"
  !insertmacro ${ACTION} "ifc"
  !insertmacro ${ACTION} "dxf"
  !insertmacro ${ACTION} "lwo"
  !insertmacro ${ACTION} "vox"
  !insertmacro ${ACTION} "bvh"
!macroend

!macro MvAdd EXT
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${MV_PROGID}" ""
!macroend
!macro MvRemove EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${MV_PROGID}"
!macroend

!macro customInstall
  ${If} $LANGUAGE == 1055
    WriteRegStr SHELL_CONTEXT "Software\Classes\${MV_PROGID}" "" "3B model"
  ${Else}
    WriteRegStr SHELL_CONTEXT "Software\Classes\${MV_PROGID}" "" "3D model"
  ${EndIf}
  RMDir /r "${MV_STORE}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${MV_PROGID}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${MV_PROGID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  !insertmacro MvEachExt MvAdd
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  !insertmacro MvEachExt MvRemove
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${MV_PROGID}"
  RMDir /r "${MV_STORE}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
