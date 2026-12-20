cmake_minimum_required(VERSION 3.20)
project(cpp2rust_clang_bridge LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(LLVM REQUIRED CONFIG)
find_package(Clang REQUIRED CONFIG)

message(STATUS "Found LLVM ${LLVM_PACKAGE_VERSION}")
message(STATUS "Using LLVMConfig.cmake in: ${LLVM_DIR}")

add_executable(cpp2rust-clang-bridge src/ast_extractor.cpp)
target_include_directories(cpp2rust-clang-bridge PRIVATE ${LLVM_INCLUDE_DIRS} ${CLANG_INCLUDE_DIRS})
target_compile_definitions(cpp2rust-clang-bridge PRIVATE ${LLVM_DEFINITIONS})
target_link_libraries(cpp2rust-clang-bridge PRIVATE clangTooling clangFrontend clangAST clangBasic)

if(CMAKE_CXX_COMPILER_ID MATCHES "Clang|GNU")
  target_compile_options(cpp2rust-clang-bridge PRIVATE -Wall -Wextra -Wpedantic)
endif()
