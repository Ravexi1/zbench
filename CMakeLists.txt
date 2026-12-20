cmake_minimum_required(VERSION 3.20)
project(zbench VERSION 0.1.0 LANGUAGES CXX)

if(NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
  message(FATAL_ERROR "The v1 SDK process runner requires Linux or WSL.")
endif()
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(nlohmann_json 3.11 QUIET)
if(NOT nlohmann_json_FOUND)
  include(FetchContent)
  if(POLICY CMP0135)
    cmake_policy(SET CMP0135 NEW)
  endif()
  FetchContent_Declare(nlohmann_json
    URL https://github.com/nlohmann/json/releases/download/v3.12.0/json.tar.xz
    URL_HASH SHA256=42f6e95cad6ec532fd372391373363b62a14af6d771056dbfc86160e6dfff7aa
    TLS_VERIFY ON)
  FetchContent_MakeAvailable(nlohmann_json)
endif()

find_package(Threads REQUIRED)
add_library(zbench_core core/scenario.cpp core/check.cpp core/reduce.cpp core/adapter.cpp
                        core/benchmark.cpp core/fuzz.cpp core/reference.cpp)
target_include_directories(zbench_core PUBLIC core)
target_link_libraries(zbench_core PUBLIC nlohmann_json::nlohmann_json PRIVATE Threads::Threads)
target_compile_features(zbench_core PUBLIC cxx_std_20)
target_compile_options(zbench_core PRIVATE -Wall -Wextra -Wpedantic -Wconversion -Wshadow)

add_executable(zbench cli/main.cpp)
target_link_libraries(zbench PRIVATE zbench_core)
target_compile_options(zbench PRIVATE -Wall -Wextra -Wpedantic -Wconversion -Wshadow)

include(CTest)
if(BUILD_TESTING)
  add_executable(zbench_reducer_test tests/core/reducer.cpp)
  target_link_libraries(zbench_reducer_test PRIVATE zbench_core)
  add_test(NAME reducer COMMAND zbench_reducer_test)
  add_executable(zbench_fuzz_test tests/core/fuzz.cpp)
  target_link_libraries(zbench_fuzz_test PRIVATE zbench_core)
  add_test(NAME fuzz COMMAND zbench_fuzz_test)
  find_package(Python3 3.9 COMPONENTS Interpreter REQUIRED)
  add_test(NAME wallet_evidence COMMAND ${Python3_EXECUTABLE}
    ${CMAKE_CURRENT_SOURCE_DIR}/tests/wallet-qa/test_evidence.py)
  add_test(NAME core COMMAND ${Python3_EXECUTABLE}
    ${CMAKE_CURRENT_SOURCE_DIR}/tests/core/cli.py $<TARGET_FILE:zbench>)
  add_test(NAME reference COMMAND ${Python3_EXECUTABLE}
    ${CMAKE_CURRENT_SOURCE_DIR}/tests/core/reference.py $<TARGET_FILE:zbench>)
  find_package(Git 2.29 QUIET)
  if(Git_FOUND)
    add_test(NAME history COMMAND ${Python3_EXECUTABLE}
      ${CMAKE_CURRENT_SOURCE_DIR}/tests/core/test_history.py)
  endif()
  set(ZBENCH_TEST_ADAPTER "" CACHE FILEPATH "Run the live SDK tests with this built adapter")
  if(ZBENCH_TEST_ADAPTER)
    add_test(NAME sdk COMMAND ${Python3_EXECUTABLE}
      ${CMAKE_CURRENT_SOURCE_DIR}/tests/core/live.py $<TARGET_FILE:zbench> ${ZBENCH_TEST_ADAPTER})
  endif()
endif()
