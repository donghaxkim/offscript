// Inside onclick="..." the browser looks names up on the element and on `document` before it looks at
// your own functions, so onclick="clear()" calls document.clear. This list was read from Chromium 159.
const EVERYWHERE = new Set(`
  accessKey activeElement activeViewTransition addEventListener adoptNode adoptedStyleSheets after afterHTML
  afterHTMLUnsafe alinkColor all anchors animate append appendChild appendHTML appendHTMLUnsafe applets
  ariaActionsElements ariaActiveDescendantElement ariaAtomic ariaAutoComplete ariaBrailleLabel
  ariaBrailleRoleDescription ariaBusy ariaChecked ariaColCount ariaColIndex ariaColIndexText ariaColSpan
  ariaControlsElements ariaCurrent ariaDescribedByElements ariaDescription ariaDetailsElements ariaDisabled
  ariaErrorMessageElements ariaExpanded ariaFlowToElements ariaHasPopup ariaHidden ariaInvalid
  ariaKeyShortcuts ariaLabel ariaLabelledByElements ariaLevel ariaLive ariaModal ariaMultiLine
  ariaMultiSelectable ariaNotify ariaOrientation ariaPlaceholder ariaPosInSet ariaPressed ariaReadOnly
  ariaRelevant ariaRequired ariaRoleDescription ariaRowCount ariaRowIndex ariaRowIndexText ariaRowSpan
  ariaSelected ariaSetSize ariaSort ariaValueMax ariaValueMin ariaValueNow ariaValueText assignedSlot
  attachInternals attachShadow attributeStyleMap attributes autocapitalize autocorrect autofocus baseURI
  before beforeHTML beforeHTMLUnsafe bgColor blur body captureEvents caretPositionFromPoint
  caretRangeFromPoint characterSet charset checkValidity checkVisibility childElementCount childNodes children
  classList className clear click clientHeight clientLeft clientTop clientWidth cloneNode close closest
  command commandForElement compareDocumentPosition compatMode computedStyleMap constructor contains
  contentEditable contentType cookie createAttribute createAttributeNS createCDATASection createComment
  createDocumentFragment createElement createElementNS createEvent createExpression createNSResolver
  createNodeIterator createProcessingInstruction createRange createTextNode createTreeWalker currentCSSZoom
  currentScript customElementRegistry dataset defaultView designMode dir disabled dispatchEvent doctype
  documentElement documentURI domain draggable editContext elementFromPoint elementTiming elementsFromPoint
  embeds enterKeyHint evaluate execCommand exitFullscreen exitPictureInPicture exitPointerLock featurePolicy
  fgColor firstChild firstElementChild focus focusGroup focusGroupStart fonts form formAction formEnctype
  formMethod formNoValidate formTarget forms fragmentDirective fullscreen fullscreenElement fullscreenEnabled
  getAnimations getAttribute getAttributeNS getAttributeNames getAttributeNode getAttributeNodeNS
  getBoundingClientRect getClientRects getElementById getElementsByClassName getElementsByName
  getElementsByTagName getElementsByTagNameNS getHTML getRootNode getSelection hasAttribute hasAttributeNS
  hasAttributes hasChildNodes hasFocus hasOwnProperty hasPointerCapture hasStorageAccess
  hasUnpartitionedCookieAccess head hidden hidePopover id images implementation importNode inert innerHTML
  innerText inputEncoding inputMode insertAdjacentElement insertAdjacentHTML insertAdjacentText insertBefore
  interestForElement isConnected isContentEditable isDefaultNamespace isEqualNode isPrototypeOf isSameNode
  labels lang lastChild lastElementChild lastModified linkColor links localName location lookupNamespaceURI
  lookupPrefix matches moveBefore name namespaceURI nextElementSibling nextSibling nodeName nodeType nodeValue
  nonce normalize offsetHeight offsetLeft offsetParent offsetTop offsetWidth open outerHTML outerText
  ownerDocument parentElement parentNode part pictureInPictureElement pictureInPictureEnabled plugins
  pointerLockElement popover popoverTargetAction popoverTargetElement prefix prepend prependHTML
  prependHTMLUnsafe prerendering previousElementSibling previousSibling propertyIsEnumerable pseudo
  queryCommandEnabled queryCommandIndeterm queryCommandState queryCommandSupported queryCommandValue
  querySelector querySelectorAll readyState referrer releaseEvents releasePointerCapture remove
  removeAttribute removeAttributeNS removeAttributeNode removeChild removeEventListener replaceChild
  replaceChildren replaceWith replaceWithHTML replaceWithHTMLUnsafe reportValidity requestFullscreen
  requestPointerLock requestStorageAccess role rootElement scripts scroll scrollBy scrollHeight scrollIntoView
  scrollIntoViewIfNeeded scrollLeft scrollTo scrollTop scrollWidth scrollingElement setAttribute
  setAttributeNS setAttributeNode setAttributeNodeNS setCustomValidity setHTML setHTMLUnsafe setPointerCapture
  shadowRoot showPopover slot spellcheck startViewTransition streamAfterHTML streamAfterHTMLUnsafe
  streamAppendHTML streamAppendHTMLUnsafe streamBeforeHTML streamBeforeHTMLUnsafe streamHTML streamHTMLUnsafe
  streamPrependHTML streamPrependHTMLUnsafe streamReplaceWithHTML streamReplaceWithHTMLUnsafe style
  styleSheets tabIndex tagName textContent timeline title toLocaleString toString toggleAttribute
  togglePopover translate type validationMessage validity value valueOf virtualKeyboardPolicy visibilityState
  vlinkColor wasDiscarded webkitCancelFullScreen webkitCurrentFullScreenElement webkitExitFullscreen
  webkitFullscreenElement webkitFullscreenEnabled webkitHidden webkitIsFullScreen webkitMatchesSelector
  webkitRequestFullScreen webkitRequestFullscreen webkitVisibilityState when willValidate write writeln
  writingSuggestions xmlEncoding xmlStandalone xmlVersion
`.trim().split(/\s+/));
const EXTRA = {
  select: new Set('add autocomplete item length multiple namedItem options required selectedIndex selectedOptions showPicker size'.split(' ')),
  input: new Set('accept align alt autocomplete checked createValueRange defaultChecked defaultValue dirName files height incremental indeterminate list max maxLength min minLength multiple pattern placeholder readOnly required select selectionDirection selectionEnd selectionStart setRangeText setSelectionRange showPicker size src step stepDown stepUp useMap valueAsDate valueAsNumber webkitEntries webkitdirectory width'.split(' ')),
};
const FORM = new Set('acceptCharset action autocomplete elements encoding enctype length method noValidate rel relList requestSubmit reset submit target'.split(' '));

export const isShadowedInAttribute = (name, tag, inForm) =>
  EVERYWHERE.has(name) || Boolean(EXTRA[tag]?.has(name)) || Boolean(inForm && FORM.has(name));
