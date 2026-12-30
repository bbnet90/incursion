// All words on the screen. English first; other languages fall back to it.
type Dict = Record<string, string | string[][]>
type Lang = "en" | "tr"

const en: Dict = {
    mine: "My designs", newDesign: "New design", mineNone: "Your designs will be kept here by themselves.", openNow: "Open now", sureDelete: "Delete?", mineFailed: "This design could not be opened.",
    mineStays: "They are kept only on this device, inside this app. To move one or keep a copy, use Save project.", keptDesign: "Your earlier design is in My designs.",
    gradient: "Gradient", "to-out": "Round", oneColor: "One colour", "to-down": "Vertical", "to-right": "Horizontal", "to-down-right": "Diagonal", "to-up-right": "Other diagonal", noGradient: "No gradient", strength: "Strength",
    gradientHint: "Choose the colours and the direction, then tap anything on the page: shape, text, photo, drawing or group. On an empty area it fills that area.",
    pageShape: "Page shape", otherShape: "Other shape", shapeWrong: "Write the shape like 9:16.", hideMenu: "Hide menu",
    ai: "AI", aiTitle: "Make a design with AI", aiMake: "Make it", aiWorking: "Working… press to stop", aiMade: "Made with AI", aiNone: "Your AI designs will be kept here.",
    aiExample: "For example: a round badge for a tennis club called Ace",
    aiAbout: "Describe a small design and the AI builds it from text and shapes. You can change every part.", aiGetKey: "You need your own OpenRouter key. You can make one for free at openrouter.ai/keys.",
    aiKey: "OpenRouter key", aiSaveKey: "Save key", aiKeyStays: "The key is kept only on this device. It is never put in your projects or pictures.",
    aiPrivate: "Only your sentence is sent, not your page. Free models may keep it, so leave out private information.",
    aiPlaced: "To change its parts, press Ungroup.", aiSettings: "AI settings", aiModel: "AI model", aiForget: "Remove key",
    aiKeyWrong: "OpenRouter did not accept the key. Remove it below and paste it again.", aiCredit: "There is not enough credit on your OpenRouter account.", aiOffline: "No connection to OpenRouter. Check your internet.",
    aiAnswer: "The AI's answer could not be used. Try again or describe it differently.", aiSlow: "The AI took too long. Try again or choose the other model.", aiBusy: "The AI is busy or your free limit is used up. Try again later.",
    appName: "Incursion", untitled: "Untitled design",
    templates: "Templates", text: "Text", photos: "Photos", shapes: "Shapes", draw: "Draw", layers: "Layers", page: "Page",
    undo: "Undo", redo: "Redo", zoomIn: "Zoom in", zoomOut: "Zoom out", fit: "Fit page to window", dark: "Dark mode", light: "Light mode", help: "Shortcuts",
    openProject: "Open", saveProject: "Save project", download: "Download",
    // templates and page
    startBlank: "Blank page", customSize: "Custom size", width: "Width", height: "Height", create: "Create", designs: "Ready designs",
    replaceDesign: "This replaces what is on the page. You can undo it.",
    pageSize: "Page size", pageColor: "Page colour", noBackground: "No background", helpers: "Helpers", grid: "Grid lines", snap: "Snap to edges and centres",
    ruler: "Ruler", verticalGuide: "Vertical guide (px)", horizontalGuide: "Horizontal guide (px)", addVerticalGuide: "Add vertical guide", addHorizontalGuide: "Add horizontal guide", removeGuides: "Remove guides",
    pages: "Pages", pageNumber: "Page {0}", pageCount: "{0} pages", addPage: "Add page", duplicatePage: "Duplicate page", deletePage: "Delete page", movePageLeft: "Move page left", movePageRight: "Move page right", thisPage: "This page", allPages: "All pages",
    // text
    addHeading: "Add a heading", addSubheading: "Add a subheading", addBody: "Add body text", heading: "Heading", subheading: "Subheading", body: "Write something here",
    textHint: "Double-click any text on the page to change it.", textStyles: "Text styles",
    addOwnFont: "Add your own font", myFonts: "My fonts", fontWrongType: "Choose a .ttf, .otf, .woff or .woff2 font file.", fontTooBig: "This font file is too large (max 10 MB).", fontLimit: "You can add at most 30 fonts.", fontFailed: "This font file could not be loaded.",
    // photos
    choosePhoto: "Choose photos", dropHere: "Drop photos here", photoHint: "Or drag photos from your files onto the page, or paste with Ctrl+V. See-through PNGs stay see-through.",
    inDesign: "In this design",
    // shapes and drawing
    shapeHint: "Click a shape to add it, or drag it onto the page. To draw one yourself, turn on the option below.",
    drawShapes: "Draw shapes by dragging", customShape: "Free polygon", polygonHint: "Click for each corner. Click the first corner again to finish.",
    tools: "Tools", brushes: "Brushes", size: "Size", opacity: "Opacity", colors: "Colours", color1: "Colour 1", color2: "Colour 2", swap: "Swap colours",
    select: "Select", lasso: "Free select", pan: "Move view", zoom: "Magnifier", erase: "Eraser", fill: "Fill", pick: "Pick colour",
    pencil: "Pencil", brush: "Brush", calligraphy: "Calligraphy", marker: "Marker", crayon: "Crayon", spray: "Spray", watercolor: "Watercolour",
    dotted: "Dotted", charcoal: "Charcoal", drybrush: "Dry brush", airbrush: "Airbrush", neon: "Neon", sketch: "Sketchy", confetti: "Confetti",
    eraseAll: "Also erase photos, shapes and text", eraseAllHint: "Off: only your drawings are erased. Text you erase turns into a picture.",
    tolerance: "Fill spread", rightClick: "The right mouse button uses colour 2.",
    fillShape: "Filled", outline: "Outline",
    // layers
    layerMode: "Layer mode", layerModeHint: "Off: grab anything on the page at any time. On: only the layer you choose here can be changed.",
    noLayers: "Nothing on the page yet.", hide: "Hide", show: "Show", lock: "Lock", unlock: "Unlock", rename: "Double-click to rename",
    // the bar of the selected object
    font: "Font", fontSize: "Text size", color: "Colour", outlineColor: "Outline colour", outlineSize: "Outline size", bold: "Bold", italic: "Italic", underline: "Underline", strikethrough: "Strikethrough", list: "List",
    alignLeft: "Align left", alignCenter: "Centre", alignRight: "Align right", spacing: "Spacing", letterSpacing: "Letters", lineSpacing: "Lines", shadow: "Shadow", textCurve: "Curve", straight: "Straight",
    crop: "Crop", cutOut: "Cut out by hand", cutOutHint: "Draw around the part you want to keep.", adjust: "Adjust", corners: "Round corners", none: "None", photoInside: "Photo inside",
    "look-none": "None", "look-warm": "Warm", "look-cool": "Cool", "look-vivid": "Vivid", "look-faded": "Faded", "look-old": "Old photo", "look-noir": "Noir",
    blendMode: "Blend with what is below", "blend-source-over": "Normal", "blend-multiply": "Multiply", "blend-darken": "Darken", "blend-screen": "Screen", "blend-lighten": "Lighten", "blend-overlay": "Overlay", "blend-soft-light": "Soft light", "blend-difference": "Difference",
    myColours: "My colours", addColour: "Add colour",
    brightness: "Brightness", contrast: "Contrast", saturation: "Saturation", blur: "Blur", grayscale: "Black and white",
    retouch: "Retouch", clone: "Clone stamp", heal: "Spot healing", pickSource: "Pick source",
    cloneHint: "Alt+click or tap Pick source to choose where to copy from.", healHint: "Paint over a spot to blend it with its surroundings.",
    removeBackground: "Remove background", removeBackgroundHint: "Works on the chosen photo, or asks for one. The photo stays on this device. Use the mask brush to bring parts back.", removerLoading: "Getting ready…", removerWorking: "Removing the background…", removerDone: "Background removed. The mask brush can bring parts back.", removerMissing: "The file remover.js is missing next to the app.", removerFailed: "The background could not be removed.", area: "Area", areas: "Areas", newArea: "New area", areaFilters: "Filters of this area", areaAdd: "Paint", areaRemove: "Take away", removeArea: "Remove this area", areaHint: "Paint the part you want to change, then open its filters.", mask: "Mask", maskHide: "Hide", maskShow: "Show again", softness: "Softness", removeMask: "Remove mask",
    more: "More", temperature: "Temperature", hue: "Hue", shadows: "Shadows", highlights: "Highlights",
    blacks: "Black point", whites: "White point", midtones: "Midtones", sharpness: "Sharpness",
    toneCurve: "Tone curve", curvePoint: "Curve point {0}", reset: "Reset",
    flipX: "Flip left to right", flipY: "Flip upside down", rotate: "Rotate 90°", position: "Position", boxSize: "Size and place", posX: "X", posY: "Y", pipette: "Pick a colour from the page", hexColour: "Colour code", level: "Layer number (1 is at the back)", addColor: "Add colour", removeColor: "Remove colour", place: "Place", angle: "Angle", turns: "Turns", addTurn: "Add turn", removeTurn: "Remove turn", forward: "To front", backward: "To back",
    up: "One step up", down: "One step down", duplicate: "Duplicate", remove: "Delete", group: "Group", ungroup: "Ungroup",
    left: "Left", center: "Centre", right: "Right", top: "Top", middle: "Middle", bottom: "Bottom", spaceX: "Equal gaps across", spaceY: "Equal gaps down",
    arrange: "Order", alignTo: "Align", done: "Done", cancel: "Cancel",
    square: "Square",
    // download
    fileType: "File type", scale: "Size", transparent: "See-through background", copyImage: "Copy as picture", quality: "Quality",
    pngHint: "Best for most things", jpgHint: "Small file, no transparency", webpHint: "Small file for the web", svgHint: "For printing and other design apps", pdfHint: "For printing; text is saved as a picture", pptxHint: "Slides for PowerPoint", pptxText: "Texts can be edited", pptxNote: "If a font is not installed on that computer, PowerPoint shows a similar one. Untick the box and it looks exactly the same, but texts become part of the picture.",
    // messages
    saved: "Saved: {0}", preparing: "Preparing the picture…", preparingNow: "Preparing…", preparingPage: "Preparing… page {0} of {1}", exportCapped: "Too large for a picture; made at {0} × {1} px.", copied: "Copied. You can paste it in another app.", copyFailed: "Copying is not possible here. Use Download.",
    psdOpening: "Opening the Photoshop file…", psdFailed: "This Photoshop file could not be opened. RGB files with 8 bits work best.", psdLost: "Layers whose effects or adjustments are not shown: {0}.", psdFonts: "Missing fonts were replaced: {0}.",
    openFailed: "This file is not a design made with this app.", photoFailed: "{0} could not be opened as a photo.", exportFailed: "The picture could not be made. Try a smaller size.",
    restored: "Your last design is back.", recovered: "The app stopped and was started again. Your last saved design is back.", recoveredFresh: "The app stopped twice, so it started with an empty page. Your design is in My designs.",
    openWouldLose: "The design on the page could not be saved. Use Save project first. Opening again replaces it.", fontInUse: "This font is used in {0} of your designs. They will show another font.",
    savingNow: "Saving…", notSavedTitle: "Your last changes are not saved", notSavedBody: "This computer could not write them. The disk may be full. Stay here and use Save project to keep a copy somewhere else.", stay: "Stay here", closeAnyway: "Close anyway", eraseNothing: "There is no drawing here to erase. To erase photos or text, turn on the option in the Draw panel.",
    storageFailed: "Autosave is not working here. Use Save project to keep your design.",
    // object names
    image: "Photo", stroke: "Drawing", shape: "Shape", polygon: "Polygon",
    line: "Line", curve: "Curve", oval: "Oval", rect: "Rectangle", roundrect: "Rounded rectangle", triangle: "Triangle", righttriangle: "Right triangle",
    diamond: "Diamond", pentagon: "Pentagon", hexagon: "Hexagon", "arrow-right": "Arrow right", "arrow-left": "Arrow left", "arrow-up": "Arrow up", "arrow-down": "Arrow down",
    star4: "Star, 4 points", star5: "Star, 5 points", star6: "Star, 6 points", "callout-rect": "Speech box", "callout-oval": "Speech bubble", "callout-cloud": "Thought cloud",
    heart: "Heart", lightning: "Lightning",
    // shortcuts
    keys: [["Q or V", "Select"], ["D or P", "Pencil"], ["E", "Eraser"], ["B", "Fill"], ["G", "Gradient"], ["C or I", "Pick colour"], ["T", "Text"], ["A or L", "Free select"], ["Z", "Magnifier"],
        ["Space + drag", "Move the view"], ["Ctrl + wheel", "Zoom"], ["Ctrl + 0", "Fit page"], ["Ctrl + Z / Y", "Undo / redo"], ["Ctrl + C / V / D", "Copy / paste / duplicate"],
        ["Ctrl + 1 … 9", "Open or close a menu"], ["S", "Shapes"], ["Ctrl + ↑ / ↓", "One layer up / down (Shift: to front / back)"], ["Alt + click", "Choose what is behind"], ["Middle or side button + drag", "Move the view"], ["Middle click", "Glide over the page"], ["Ctrl + G", "Group"], ["Ctrl + S", "Save project"], ["PageUp / PageDown", "Previous / next page"], ["Delete", "Delete"], ["Arrows", "Move a little (Shift: more)"], ["Shift while drawing", "Square or circle"], ["Alt while moving", "No snapping"], ["Esc", "Cancel"]]
}

const tr: Dict = {
    mine: "Tasarımlarım", newDesign: "Yeni tasarım", mineNone: "Tasarımların burada kendiliğinden saklanır.", openNow: "Şu an açık", sureDelete: "Silinsin mi?", mineFailed: "Bu tasarım açılamadı.",
    mineStays: "Yalnızca bu cihazda, bu uygulamanın içinde saklanır. Taşımak ya da yedeklemek için Projeyi kaydet düğmesini kullan.", keptDesign: "Önceki tasarımın Tasarımlarım bölümünde.",
    gradient: "Gradyan", "to-out": "Dairesel", oneColor: "Tek renk", "to-down": "Düşey", "to-right": "Yatay", "to-down-right": "Çapraz", "to-up-right": "Ters çapraz", noGradient: "Gradyanı kaldır", strength: "Güç",
    gradientHint: "Renkleri ve yönü seç, sonra sayfada istediğin şeye dokun: şekil, yazı, fotoğraf, çizim ya da grup. Boş bir alana dokunursan orayı doldurur.",
    pageShape: "Sayfa oranı", otherShape: "Başka oran", shapeWrong: "Oranı 9:16 gibi yaz.", hideMenu: "Menüyü gizle",
    ai: "Yapay zekâ", aiTitle: "Yapay zekâyla tasarım yap", aiMake: "Oluştur", aiWorking: "Çalışıyor… durdurmak için bas", aiMade: "Yapay zekâyla yapılanlar", aiNone: "Yapay zekâ tasarımların burada durur.",
    aiExample: "Örneğin: As adlı tenis kulübü için yuvarlak bir rozet",
    aiAbout: "Küçük bir tasarımı anlat, yapay zekâ yazı ve şekillerle kursun. Her parçasını değiştirebilirsin.", aiGetKey: "Kendi OpenRouter anahtarın gerekir. openrouter.ai/keys adresinde ücretsiz oluşturabilirsin.",
    aiKey: "OpenRouter anahtarı", aiSaveKey: "Anahtarı kaydet", aiKeyStays: "Anahtar yalnızca bu cihazda kalır. Projelerine ve resimlerine eklenmez.",
    aiPrivate: "Yalnızca yazdığın cümle gönderilir, sayfan gönderilmez. Ücretsiz modeller bunu saklayabilir, özel bilgi yazma.",
    aiPlaced: "Parçalarını değiştirmek için Grubu çöz düğmesine bas.", aiSettings: "Yapay zekâ ayarları", aiModel: "Yapay zekâ modeli", aiForget: "Anahtarı kaldır",
    aiKeyWrong: "OpenRouter anahtarı kabul etmedi. Aşağıdan kaldırıp yeniden yapıştır.", aiCredit: "OpenRouter hesabında yeterli bakiye yok.", aiOffline: "OpenRouter'a bağlanılamadı. İnternetini denetle.",
    aiAnswer: "Yapay zekânın yanıtı kullanılamadı. Yeniden dene ya da başka türlü anlat.", aiSlow: "Yapay zekâ çok uzun sürdü. Yeniden dene ya da öbür modeli seç.", aiBusy: "Yapay zekâ meşgul ya da ücretsiz sınırın doldu. Daha sonra yeniden dene.",
    appName: "Incursion", untitled: "Adsız tasarım",
    templates: "Şablonlar", text: "Yazı", photos: "Fotoğraf", shapes: "Şekiller", draw: "Çizim", layers: "Katmanlar", page: "Sayfa",
    undo: "Geri al", redo: "Yinele", zoomIn: "Yakınlaştır", zoomOut: "Uzaklaştır", fit: "Sayfayı pencereye sığdır", dark: "Koyu görünüm", light: "Açık görünüm", help: "Kısayollar",
    openProject: "Aç", saveProject: "Projeyi kaydet", download: "İndir",
    startBlank: "Boş sayfa", customSize: "Özel boyut", width: "Genişlik", height: "Yükseklik", create: "Oluştur", designs: "Hazır tasarımlar",
    replaceDesign: "Sayfadakilerin yerine yeni tasarım geldi. Geri alabilirsin.",
    pageSize: "Sayfa boyutu", pageColor: "Sayfa rengi", noBackground: "Dolgusuz", helpers: "Yardımcılar", grid: "Izgara çizgileri", snap: "Kenarlara ve ortaya hizala",
    ruler: "Cetvel", verticalGuide: "Dikey kılavuz (px)", horizontalGuide: "Yatay kılavuz (px)", addVerticalGuide: "Dikey kılavuz ekle", addHorizontalGuide: "Yatay kılavuz ekle", removeGuides: "Kılavuzları kaldır",
    pages: "Sayfalar", pageNumber: "Sayfa {0}", pageCount: "{0} sayfa", addPage: "Sayfa ekle", duplicatePage: "Sayfayı çoğalt", deletePage: "Sayfayı sil", movePageLeft: "Sayfayı sola taşı", movePageRight: "Sayfayı sağa taşı", thisPage: "Bu sayfa", allPages: "Tüm sayfalar",
    addHeading: "Başlık ekle", addSubheading: "Alt başlık ekle", addBody: "Metin ekle", heading: "Başlık", subheading: "Alt başlık", body: "Buraya bir şey yaz",
    textHint: "Değiştirmek için sayfadaki yazıya çift tıkla.", textStyles: "Yazı stilleri",
    addOwnFont: "Kendi yazı tipini ekle", myFonts: "Yazı tiplerim", fontWrongType: ".ttf, .otf, .woff ya da .woff2 biçiminde bir yazı tipi seç.", fontTooBig: "Bu yazı tipi dosyası çok büyük (en çok 10 MB).", fontLimit: "En çok 30 yazı tipi ekleyebilirsin.", fontFailed: "Bu yazı tipi dosyası yüklenemedi.",
    choosePhoto: "Fotoğraf seç", dropHere: "Fotoğrafları buraya bırak", photoHint: "Fotoğrafları dosyalarından sayfaya sürükleyebilir ya da Ctrl+V ile yapıştırabilirsin. Saydam PNG'ler saydam kalır.",
    inDesign: "Bu tasarımdakiler",
    shapeHint: "Eklemek için bir şekle tıkla ya da sayfaya sürükle. Kendin çizmek için aşağıdaki seçeneği aç.",
    drawShapes: "Şekilleri sürükleyerek çiz", customShape: "Serbest çokgen", polygonHint: "Her köşe için tıkla. Bitirmek için ilk köşeye yeniden tıkla.",
    tools: "Araçlar", brushes: "Fırçalar", size: "Kalınlık", opacity: "Opaklık", colors: "Renkler", color1: "1. renk", color2: "2. renk", swap: "Renkleri değiştir",
    select: "Seç", lasso: "Serbest seç", pan: "Görünümü kaydır", zoom: "Büyüteç", erase: "Silgi", fill: "Boya kovası", pick: "Renk al",
    pencil: "Kalem", brush: "Fırça", calligraphy: "Kaligrafi", marker: "Keçeli kalem", crayon: "Pastel", spray: "Sprey", watercolor: "Sulu boya",
    dotted: "Noktalı", charcoal: "Kömür kalem", drybrush: "Kuru fırça", airbrush: "Hava fırçası", neon: "Neon", sketch: "Karalama", confetti: "Konfeti",
    eraseAll: "Fotoğraf, şekil ve yazıları da sil", eraseAllHint: "Kapalıyken yalnızca çizimlerin silinir. Bir kısmını sildiğin yazı resme dönüşür.",
    tolerance: "Boyanın yayılması", rightClick: "Farenin sağ tuşu 2. rengi kullanır.",
    fillShape: "Dolu", outline: "Çerçeve",
    layerMode: "Katman modu", layerModeHint: "Kapalı: sayfadaki her şeyi istediğin an tutabilirsin. Açık: yalnızca buradan seçtiğin katman değişir.",
    noLayers: "Sayfada henüz bir şey yok.", hide: "Gizle", show: "Göster", lock: "Kilitle", unlock: "Kilidi aç", rename: "Adını değiştirmek için çift tıkla",
    font: "Yazı tipi", fontSize: "Yazı boyutu", color: "Renk", outlineColor: "Çerçeve rengi", outlineSize: "Çerçeve kalınlığı", bold: "Kalın", italic: "Eğik", underline: "Altı çizili", strikethrough: "Üstü çizili", list: "Liste",
    alignLeft: "Sola yasla", alignCenter: "Ortala", alignRight: "Sağa yasla", spacing: "Aralık", letterSpacing: "Harf arası", lineSpacing: "Satır arası", shadow: "Gölge", textCurve: "Kavis", straight: "Düz",
    crop: "Kırp", cutOut: "Elle kes", cutOutHint: "Kalmasını istediğin kısmın çevresini çiz.", adjust: "Ayarla", corners: "Yuvarlak köşe", none: "Yok", photoInside: "İçine fotoğraf",
    "look-none": "Yok", "look-warm": "Sıcak", "look-cool": "Soğuk", "look-vivid": "Canlı", "look-faded": "Soluk", "look-old": "Eski fotoğraf", "look-noir": "Siyah beyaz film",
    blendMode: "Alttakiyle karıştır", "blend-source-over": "Normal", "blend-multiply": "Çarp", "blend-darken": "Koyulaştır", "blend-screen": "Ekran", "blend-lighten": "Açıklaştır", "blend-overlay": "Kaplama", "blend-soft-light": "Yumuşak ışık", "blend-difference": "Fark",
    myColours: "Renklerim", addColour: "Renk ekle",
    brightness: "Parlaklık", contrast: "Karşıtlık", saturation: "Doygunluk", blur: "Bulanıklık", grayscale: "Siyah beyaz",
    retouch: "Rötuş", clone: "Klon damgası", heal: "Leke sil", pickSource: "Kaynak seç",
    cloneHint: "Kopyalanacak yeri seçmek için Alt+tıkla ya da Kaynak seç'e dokun.", healHint: "Çevresine uydurmak için lekenin üstünü boya.",
    removeBackground: "Arka planı sil", removeBackgroundHint: "Seçili fotoğrafta çalışır, seçili yoksa fotoğraf ister. Fotoğraf bu cihazdan çıkmaz. Silinen yerleri maske fırçasıyla geri getirebilirsin.", removerLoading: "Hazırlanıyor…", removerWorking: "Arka plan siliniyor…", removerDone: "Arka plan silindi. Maske fırçası silinen yerleri geri getirir.", removerMissing: "Uygulamanın yanındaki remover.js dosyası eksik.", removerFailed: "Arka plan silinemedi.", area: "Bölge", areas: "Bölgeler", newArea: "Yeni bölge", areaFilters: "Bu bölgenin filtreleri", areaAdd: "Boya", areaRemove: "Çıkar", removeArea: "Bu bölgeyi sil", areaHint: "Değiştirmek istediğin yeri boya, sonra filtrelerini aç.", mask: "Maske", maskHide: "Gizle", maskShow: "Geri getir", softness: "Yumuşaklık", removeMask: "Maskeyi kaldır",
    more: "Daha fazla", temperature: "Sıcaklık", hue: "Ton", shadows: "Gölgeler", highlights: "Parlak alanlar",
    blacks: "Siyah noktası", whites: "Beyaz noktası", midtones: "Orta tonlar", sharpness: "Keskinlik",
    toneCurve: "Ton eğrisi", curvePoint: "Eğri noktası {0}", reset: "Sıfırla",
    flipX: "Sağa sola çevir", flipY: "Baş aşağı çevir", rotate: "90° döndür", position: "Konum", boxSize: "Boyut ve yer", posX: "X", posY: "Y", pipette: "Sayfadan renk al", hexColour: "Renk kodu", level: "Katman no. (1 en arkada)", addColor: "Renk ekle", removeColor: "Rengi sil", place: "Yer", angle: "Açı", turns: "Dönüşler", addTurn: "Dönüş ekle", removeTurn: "Dönüşü sil", forward: "En öne", backward: "En arkaya",
    up: "Bir adım öne", down: "Bir adım arkaya", duplicate: "Çoğalt", remove: "Sil", group: "Grupla", ungroup: "Grubu çöz",
    left: "Sol", center: "Yatay orta", right: "Sağ", top: "Üst", middle: "Dikey orta", bottom: "Alt", spaceX: "Yatayda eşit aralık", spaceY: "Dikeyde eşit aralık",
    arrange: "Sıra", alignTo: "Hizala", done: "Tamam", cancel: "Vazgeç", square: "Kare",
    fileType: "Dosya türü", scale: "Boyut", transparent: "Saydam arka plan", copyImage: "Resim olarak kopyala", quality: "Kalite",
    pngHint: "Çoğu iş için en iyisi", jpgHint: "Küçük dosya, saydamlık yok", webpHint: "Web için küçük dosya", svgHint: "Baskı ve başka tasarım programları için", pdfHint: "Baskı için; yazılar resim olarak kaydedilir", pptxHint: "PowerPoint sunumu", pptxText: "Yazılar düzenlenebilsin", pptxNote: "Yazı tipi o bilgisayarda yoksa PowerPoint benzerini gösterir. İşareti kaldırırsan birebir aynı görünür ama yazılar resmin parçası olur.",
    saved: "Kaydedildi: {0}", preparing: "Resim hazırlanıyor…", preparingNow: "Hazırlanıyor…", preparingPage: "Hazırlanıyor… sayfa {0} / {1}", exportCapped: "Resim çok büyüktü; {0} × {1} px olarak oluşturuldu.", copied: "Kopyalandı. Başka bir programa yapıştırabilirsin.", copyFailed: "Burada kopyalanamıyor. İndir düğmesini kullan.",
    psdOpening: "Photoshop dosyası açılıyor…", psdFailed: "Bu Photoshop dosyası açılamadı. En iyi 8 bit RGB dosyalar çalışır.", psdLost: "Efekti ya da ayarı görünmeyen katman sayısı: {0}.", psdFonts: "Olmayan yazı tipleri değiştirildi: {0}.",
    openFailed: "Bu dosya bu uygulamayla yapılmış bir tasarım değil.", photoFailed: "{0} fotoğraf olarak açılamadı.", exportFailed: "Resim oluşturulamadı. Daha küçük bir boyut dene.",
    restored: "Son tasarımın geri geldi.", recovered: "Uygulama durdu ve yeniden başladı. Son kaydedilen tasarımın geri geldi.", recoveredFresh: "Uygulama iki kez durdu, bu yüzden boş sayfayla açıldı. Tasarımın Tasarımlarım bölümünde.",
    openWouldLose: "Sayfadaki tasarım kaydedilemedi. Önce Projeyi kaydet ile sakla. Yeniden açarsan yerine yenisi gelir.", fontInUse: "Bu yazı tipi {0} tasarımında kullanılıyor. Silersen onlarda başka bir yazı tipi görünür.",
    savingNow: "Kaydediliyor…", notSavedTitle: "Son değişikliklerin kaydedilemedi", notSavedBody: "Bilgisayar yazamadı, disk dolmuş olabilir. Burada kalıp Projeyi kaydet ile başka bir yere kopya alabilirsin.", stay: "Burada kal", closeAnyway: "Yine de kapat", eraseNothing: "Burada silinecek çizim yok. Fotoğraf ya da yazı silmek için Çizim panelindeki seçeneği aç.",
    storageFailed: "Otomatik kayıt burada çalışmıyor. Tasarımını saklamak için Projeyi kaydet düğmesini kullan.",
    image: "Fotoğraf", stroke: "Çizim", shape: "Şekil", polygon: "Çokgen",
    line: "Çizgi", curve: "Eğri", oval: "Oval", rect: "Dikdörtgen", roundrect: "Yuvarlak köşeli dikdörtgen", triangle: "Üçgen", righttriangle: "Dik üçgen",
    diamond: "Eşkenar dörtgen", pentagon: "Beşgen", hexagon: "Altıgen", "arrow-right": "Sağ ok", "arrow-left": "Sol ok", "arrow-up": "Yukarı ok", "arrow-down": "Aşağı ok",
    star4: "4 köşeli yıldız", star5: "5 köşeli yıldız", star6: "6 köşeli yıldız", "callout-rect": "Konuşma kutusu", "callout-oval": "Konuşma balonu", "callout-cloud": "Düşünce balonu",
    heart: "Kalp", lightning: "Şimşek",
    "Instagram post": "Instagram gönderisi", "Instagram story": "Instagram hikâyesi", "Poster (A4)": "Afiş (A4)", Presentation: "Sunum", Logo: "Logo", "Business card": "Kartvizit",
    "Match day": "Maç günü", "Coffee offer": "Kahve kampanyası", "Big sale": "Büyük indirim", Quote: "Alıntı", "Story: new post": "Hikâye: yeni gönderi", "Story: countdown": "Hikâye: geri sayım",
    "Event poster": "Etkinlik afişi", "Notice poster": "Duyuru afişi", "Price list": "Fiyat listesi", "Title slide": "Sunum kapağı", "Round logo": "Yuvarlak logo",
    Birthday: "Doğum günü", "We are hiring": "İş ilanı", "Three tips": "Üç öneri", "New product": "Yeni ürün", "Story: question": "Hikâye: soru", "Story: discount": "Hikâye: indirim", "Story: invitation": "Hikâye: davetiye",
    "Concert poster": "Konser afişi", "Course poster": "Kurs afişi", "Lost pet": "Kayıp ilanı", "Slide: list": "Slayt: liste", "Slide: big number": "Slayt: büyük sayı", "Slide: compare": "Slayt: karşılaştırma",
    "Hexagon logo": "Altıgen logo", "Coffee logo": "Kahve logosu", "Letter logo": "Harf logosu", "Dark card": "Koyu kartvizit", "Thank you card": "Teşekkür kartı",
    keys: [["Q ya da V", "Seç"], ["D ya da P", "Kalem"], ["E", "Silgi"], ["B", "Boya kovası"], ["G", "Gradyan"], ["C ya da I", "Renk al"], ["T", "Yazı"], ["A ya da L", "Serbest seç"], ["Z", "Büyüteç"],
        ["Boşluk + sürükle", "Görünümü kaydır"], ["Ctrl + tekerlek", "Yakınlaştır"], ["Ctrl + 0", "Sayfayı sığdır"], ["Ctrl + Z / Y", "Geri al / yinele"], ["Ctrl + C / V / D", "Kopyala / yapıştır / çoğalt"],
        ["Ctrl + 1 … 9", "Menü aç ya da kapat"], ["S", "Şekiller"], ["Ctrl + ↑ / ↓", "Bir katman öne / arkaya (Shift: en öne / en arkaya)"], ["Alt + tıklama", "Arkadakini seç"], ["Orta ya da yan tuş + sürükle", "Görünümü kaydır"], ["Orta tuşa tıkla", "Sayfada süzül"], ["Ctrl + G", "Grupla"], ["Ctrl + S", "Projeyi kaydet"], ["PageUp / PageDown", "Önceki / sonraki sayfa"], ["Delete", "Sil"], ["Oklar", "Biraz kaydır (Shift: daha çok)"], ["Çizerken Shift", "Kare ya da daire"], ["Taşırken Alt", "Hizalama kapalı"], ["Esc", "Vazgeç"]]
}

export const words: Record<Lang, Dict> = { en, tr }
// On a phone or tablet nobody clicks or presses Ctrl. An empty text is left out.
const touch: Record<Lang, Record<string, string>> = {
    en: {
        textHint: "Double-tap any text on the page to change it.",
        photoHint: "Photos stay on this device. See-through PNGs stay see-through.",
        shapeHint: "Tap a shape to add it. To draw one yourself, turn on the option below.",
        polygonHint: "Tap for each corner. Tap the first corner again to finish.",
        rightClick: "", rename: "Double-tap to rename",
        cloneHint: "Tap Pick source to choose where to copy from."
    },
    tr: {
        textHint: "Değiştirmek için sayfadaki yazıya çift dokun.",
        photoHint: "Fotoğraflar bu cihazda kalır. Saydam PNG'ler saydam kalır.",
        shapeHint: "Eklemek için bir şekle dokun. Kendin çizmek için aşağıdaki seçeneği aç.",
        polygonHint: "Her köşe için dokun. Bitirmek için ilk köşeye yeniden dokun.",
        rightClick: "", rename: "Adını değiştirmek için çift dokun",
        cloneHint: "Kopyalanacak yeri seçmek için Kaynak seç'e dokun."
    }
}
// Android counts too: many phones say that they also have a mouse
const byTouch = typeof matchMedia === "function" && (matchMedia("(pointer: coarse)").matches || /Android/.test(navigator.userAgent))

let current: Lang = "en"

export const language = (): Lang => current
export function setLanguage(code?: string | null): void { if (words[code as Lang]) current = code as Lang }
export function t(key: "keys"): string[][]
export function t(key: string, ...values: string[]): string
export function t(key: string, ...values: string[]): string | string[][] {
    const text = (byTouch ? touch[current][key] : undefined) ?? words[current][key] ?? en[key] ?? key
    return typeof text === "string" ? text.replace(/\{(\d)\}/g, (_, i) => values[i] ?? "") : text
}
